// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IERC20 {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

/**
 * @title NeroEscrow (v2)
 * @notice Contrato de escrow para pagos P2P en criptomonedas (USDT/USDC/DAI/POL/ETH).
 *
 * v2 — SETTLE FLEXIBLE
 * ---------------------------------------------------------------------------
 * Se introduce settle(orderId, sellerAmount, feeAmount, refundAmount):
 * un unico metodo de cierre con PODER ABSOLUTO del admin que reparte el monto
 * retenido entre VENDEDOR, FEEWALLET y COMPRADOR (refund) segun montos explicitos.
 *
 * Regla de integridad: sellerAmount + feeAmount + refundAmount == amount.
 *   - refund SIEMPRE va al comprador (buyer del escrow).
 *   - fee SIEMPRE va a la feeWallet (puede ser 0).
 *   - permite refund parcial + pago parcial simultaneos (base para compras
 *     grupales / ajustes de precio futuros sin volver a redeployar).
 *
 * releaseOrder y cancelOrder se MANTIENEN por compatibilidad y ahora son
 * wrappers de settle:
 *   - releaseOrder(id) -> settle(id, sellerNet, fee, 0)   (fee = amount*feeBps/10000)
 *   - cancelOrder(id)  -> settle(id, 0, 0, amount)          (reembolso 100%)
 *
 * GAS / NATIVO
 * ---------------------------------------------------------------------------
 * El monto se guarda en una UNIDAD COMUN (menor precision entre token y nativo).
 * En fondeo nativo el value queda en el contrato y el gas consumido se descuenta
 * de ese balance; por eso el reparto nativo se calcula proporcionalmente sobre el
 * BALANCE REAL del contrato (no sobre amount), evitando reverts por sumas que
 * excedan el saldo disponible.
 */
contract NeroEscrow {
    address public admin;
    /// @notice Admin propuesto en el traspaso en dos pasos (Ownable2Step).
    address public pendingAdmin;
    address public feeWallet;
    uint256 public feeBps; // Comision en puntos base. Ej: 300 = 3%

    // ─── WHITELIST DE TOKENS (v3) ───────────────────────────────────────────
    // Solo se puede fondear con tokens habilitados por el admin. En v2 el
    // comprador elegía el token libremente; con esto, aunque llame directo al
    // contrato sin pasar por el frontend, no puede fondear con un ERC20 propio
    // sin valor.
    mapping(address => bool) public isAllowedToken;

    struct Escrow {
        address buyer;
        address seller;
        // 0x0 = moneda nativa de la red; direccion = ERC20.
        address token;
        uint256 amount;     // Monto total retenido (productos + envio), unidad comun.
        bool deposited;     // El comprador fondeo.
        bool released;      // Ya se cerro (settled). Se mantiene el nombre por compat de ABI.
        uint256 createdAt;
    }

    // orderId (string) -> escrow
    mapping(string => Escrow) public escrows;

    event OrderFunded(string indexed orderId, address indexed buyer, address indexed seller, address token, uint256 amount);
    event OrderReleased(string indexed orderId, address indexed seller, uint256 sellerNet, uint256 fee);
    event OrderCancelled(string indexed orderId, address indexed buyer, uint256 amount);
    // Evento unificado de cierre (v2). Se emite SIEMPRE en settle().
        event OrderSettled(
        string indexed orderId,
        address indexed seller,
        address indexed buyer,
        uint256 sellerAmount,
        uint256 feeAmount,
        uint256 refundAmount
    );

    // Eventos de administración (auditoría de cambios de configuración).
    event TokenAllowed(address indexed token);
    event TokenDisallowed(address indexed token);
    event AdminTransferStarted(address indexed currentAdmin, address indexed pendingAdmin);
    event AdminTransferred(address indexed previousAdmin, address indexed newAdmin);
    event AdminTransferCancelled(address indexed cancelledAdmin);

    constructor() {
        admin = msg.sender;
        feeWallet = msg.sender;
        feeBps = 300; // Default 3%
    }

        modifier onlyAdmin() {
        require(msg.sender == admin, "Solo Admin");
        _;
    }

    // ⛔ Cualquier POL/ETH enviado por error REBOTA. En v2 el nativo se podía
    //    fondear con `fundOrderNative` (función rota y eliminada), y además
    //    `settle` repartía `address(this).balance` completo en vez del monto de
    //    la orden. Al sacar la vía nativa, todo el escrow es ERC20 y el balance
    //    nativo del contrato debe ser SIEMPRE cero. Si algo llega, rebota.
    receive() external payable {
        revert("Este contrato no recibe moneda nativa");
    }

    // -- CONFIGURACION (solo admin) --
    function setFeeWallet(address _newFeeWallet) external onlyAdmin {
        require(_newFeeWallet != address(0), "Direccion invalida");
        feeWallet = _newFeeWallet;
    }

    /**
     * Traspaso de admin en DOS PASOS (Ownable2Step):
     *   1) el admin actual llama transferAdmin(nueva)
     *   2) la wallet NUEVA debe llamar acceptAdmin()
     * Un typo en la address ya no deja el contrato huérfano: sigue con el admin
     * actual hasta que la nueva acepte explícitamente.
     */
    function transferAdmin(address _newAdmin) external onlyAdmin {
        require(_newAdmin != address(0), "Direccion invalida");
        require(_newAdmin != admin, "Ya es el admin");
        pendingAdmin = _newAdmin;
        emit AdminTransferStarted(admin, _newAdmin);
    }

    function acceptAdmin() external {
        require(msg.sender == pendingAdmin, "No sos el admin pendiente");
        address previous = admin;
        admin = pendingAdmin;
        pendingAdmin = address(0);
        emit AdminTransferred(previous, admin);
    }

    function cancelAdminTransfer() external onlyAdmin {
        require(pendingAdmin != address(0), "No hay traspaso pendiente");
        address cancelled = pendingAdmin;
        pendingAdmin = address(0);
        emit AdminTransferCancelled(cancelled);
    }

    // -- WHITELIST DE TOKENS (solo admin) --
    function allowToken(address _token) external onlyAdmin {
        require(_token != address(0), "Token invalido");
        isAllowedToken[_token] = true;
        emit TokenAllowed(_token);
    }

    /**
     * OJO: deshabilitar un token NO afecta órdenes YA fondeadas con él. Esas se
     * pueden seguir liberando o reembolsando normalmente (`settle` usa el token
     * guardado en el escrow, no la whitelist). La whitelist solo controla
     * NUEVOS fondeos — si no, apagar un token congelaría los fondos de los
     * compradores que ya pagaron.
     */
    function disallowToken(address _token) external onlyAdmin {
        require(isAllowedToken[_token], "Token no habilitado");
        isAllowedToken[_token] = false;
        emit TokenDisallowed(_token);
    }

    function setFeeBps(uint256 _feeBps) external onlyAdmin {
        require(_feeBps <= 5000, "Fee max 50%");
        feeBps = _feeBps;
    }

    // -- ESTADO / LECTURA --
    function isFunded(string memory _orderId) external view returns (bool) {
        return escrows[_orderId].deposited;
    }

    function isClosed(string memory _orderId) external view returns (bool) {
        return escrows[_orderId].released;
    }

    // --------------------------------------------------------------
    // 1. EL COMPRADOR FONDEA LA ORDEN (token ERC20, requiere approve previo)
    // --------------------------------------------------------------
        /**
     * El comprador fondea la orden.
     *
     * ⚠️ CAMBIO CLAVE v3 (auditoría C3): el BUYER del escrow es `msg.sender`,
     * NO el parámetro `_buyer`. En v2 el comprador podía declarar cualquier
     * `_buyer` y cualquier `_seller`, así que quien fondeaba podía poner SU
     * segunda billetera como vendedor y recuperar el 97% del pago al liberarse
     * la orden. Con `buyer = msg.sender`, el que paga es siempre el que figura
     * como comprador, y solo él puede recibir un reembolso desde `settle`.
     *
     * Se MANTIENE la firma de 5 argumentos para no tocar el frontend, pero
     * `_buyer` pasa a ser sólo informativo: se ignora si no coincide con
     * `msg.sender` (evita romper llamados legítimos) y la fuente de verdad es
     * siempre quien firma la transacción.
     *
     * Además el token debe estar en la whitelist (`isAllowedToken`), así que
     * tampoco se puede fondear con un ERC20 propio sin valor.
     */
    function fundOrder(
        string memory _orderId,
        address _buyer,
        address _seller,
        address _tokenAddress,
        uint256 _amount
    ) external {
        Escrow storage e = escrows[_orderId];
        require(!e.deposited, "Orden ya fondeada");
        require(_amount > 0, "Monto invalido");
        require(_seller != address(0), "Direccion de vendedor invalida");
        require(_tokenAddress != address(0), "Token invalido");
        require(isAllowedToken[_tokenAddress], "Token no permitido");

        IERC20 token = IERC20(_tokenAddress);
        bool ok = token.transferFrom(msg.sender, address(this), _amount);
        require(ok, "Fallo transferencia");

        // El comprador REAL es quien firma. `_buyer` se ignora a propósito.
        address realBuyer = msg.sender;

        escrows[_orderId] = Escrow({
            buyer: realBuyer,
            seller: _seller,
            token: _tokenAddress,
            amount: _amount,
            deposited: true,
            released: false,
            createdAt: block.timestamp
        });

        emit OrderFunded(_orderId, realBuyer, _seller, _tokenAddress, _amount);
    }

    // --------------------------------------------------------------
    // ⛔ fundOrderNative ELIMINADA (auditoría C4).
    //
    // La v2 la tenía y estaba rota por dos motivos independientes:
    //   1) guardaba `_amount` sin compararlo con `msg.value`: se fondeaba con
    //      1 wei declarando el monto completo de la orden; y
    //   2) `settle` en modo nativo repartía `address(this).balance` (TODO el
    //      saldo del contrato) en vez del monto de esa orden, así que quien
    //      cerraba una orden se llevaba el saldo nativo de todas las demás.
    // Ningún flujo de la app la usaba (el modal la bloquea y su ABI no la
    // declara), pero al ser pública cualquiera podía llamarla directo. Se
    // elimina: todo el escrow pasa a ser ERC20 y el nativo rebota en receive().
    // --------------------------------------------------------------

    // --------------------------------------------------------------
    // 2. SETTLE FLEXIBLE (solo admin) -- reparte el monto retenido.
    //    sellerAmount + feeAmount + refundAmount == amount.
    //    refund -> buyer ; fee -> feeWallet ; resto -> seller.
    // --------------------------------------------------------------
    function settle(
        string memory _orderId,
        uint256 _sellerAmount,
        uint256 _feeAmount,
        uint256 _refundAmount
    ) public onlyAdmin {
        Escrow storage e = escrows[_orderId];
        require(e.deposited, "No hay fondos");
        require(!e.released, "Orden ya cerrada");
        require(
            _sellerAmount + _feeAmount + _refundAmount == e.amount,
            "Suma no coincide con monto"
        );

                // -- Reparto ERC20 (único modo soportado desde v3) --
        // La rama nativa de v2 se eliminó junto con fundOrderNative: repartía
        // `address(this).balance` completo en vez del monto de la orden, lo que
        // permitía vaciar el saldo nativo del contrato. Esas órdenes no existen
        // en un despliegue nuevo; si por algún motivo apareciera un escrow con
        // token == address(0), se rechaza en vez de adivinar.
        require(e.token != address(0), "Escrow sin token (nativo no soportado)");

        IERC20 token = IERC20(e.token);
        if (_feeAmount > 0) {
            require(token.transfer(feeWallet, _feeAmount), "Fallo envio fee");
        }
        if (_sellerAmount > 0) {
            require(token.transfer(e.seller, _sellerAmount), "Fallo envio vendedor");
        }
        if (_refundAmount > 0) {
            require(token.transfer(e.buyer, _refundAmount), "Fallo reembolso");
        }

        e.released = true; // cerrada -> evita doble settle.
        emit OrderSettled(_orderId, e.seller, e.buyer, _sellerAmount, _feeAmount, _refundAmount);
    }

    // --------------------------------------------------------------
    // 3. LIBERAR AL VENDEDOR (wrapper de settle). Mantiene compat.
    // --------------------------------------------------------------
    function releaseOrder(string memory _orderId) external onlyAdmin {
        Escrow storage e = escrows[_orderId];
        require(e.deposited, "No hay fondos");
        require(!e.released, "Orden ya cerrada");

        uint256 fee = (e.amount * feeBps) / 10000;
        uint256 sellerNet = e.amount - fee;

        settle(_orderId, sellerNet, fee, 0);
        emit OrderReleased(_orderId, e.seller, sellerNet, fee);
    }

    // --------------------------------------------------------------
    // 4. CANCELAR Y REEMBOLSAR 100% AL COMPRADOR (wrapper de settle).
    // --------------------------------------------------------------
    function cancelOrder(string memory _orderId) external onlyAdmin {
        Escrow storage e = escrows[_orderId];
        require(e.deposited, "No hay fondos");
        require(!e.released, "Orden ya cerrada");

        uint256 total = e.amount;
        settle(_orderId, 0, 0, total);
        emit OrderCancelled(_orderId, e.buyer, total);
    }
}
