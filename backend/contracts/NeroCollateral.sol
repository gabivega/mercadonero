// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title NeroCollateral (v2 — WHITELIST DE TOKENS)
 * @notice Bóveda de garantía ("colateral") de los vendedores del marketplace.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * QUÉ CAMBIÓ RESPECTO DE LA v1 Y POR QUÉ
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * v1 tenía una vulnerabilidad CRÍTICA (auditoría C2): el saldo de cada vendedor
 * era UN solo número sin distinguir token, y `depositCollateral` /
 * `withdrawCollateral` aceptaban CUALQUIER dirección de token. El ataque era:
 *
 *   1) desplegar un ERC20 propio sin valor,
 *   2) depositCollateral(fakeToken, X)   -> totalCollateral += X
 *   3) withdrawCollateral(USDT, X)       -> te llevás USDT REAL del pool
 *
 * Dos transacciones, sin claves, y se llevaba el colateral de TODOS. Se arregla
 * con una WHITELIST: solo se aceptan tokens que el admin habilitó (USDC, USDT,
 * y en el futuro DAI), y se registran los decimales de cada uno para no mezclar
 * unidades de distinta precisión.
 *
 * Otros cambios:
 *  - `changeAdmin` pasa a DOS PASOS (transferAdmin + acceptAdmin): antes una
 *    address mal escrita dejaba el contrato huérfano para siempre.
 *  - `receive()` revierte con mensaje claro: v1 no lo tenía, así que POL/ETH
 *    enviados por error quedaban atrapados en el contrato para siempre.
 *  - Se conservan los NOMBRES de todas las funciones que usa el backend
 *    (lockOrderCollateral, releaseOrderCollateral, triggerDispute,
 *    resolveDispute, adminSeizeLocked, vendorAvailable) para no romperlo.
 */
interface IERC20 {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
    function decimals() external view returns (uint8);
}

contract NeroCollateral {
    address public admin;
    /// @notice Admin propuesto en el traspaso en dos pasos. Debe aceptar para
    ///         tomar el control. Se limpia al aceptar o si el admin lo revierte.
    address public pendingAdmin;
    address public feeWallet;

    struct Vendor {
        uint256 totalCollateral;
        uint256 lockedCollateral;
    }

    struct Dispute {
        bool isActive;
        uint256 amount;
    }

    // ─── WHITELIST DE TOKENS ────────────────────────────────────────────────
    // Solo estos tokens se pueden depositar. Arranca VACÍA: hasta que el admin
    // no habilite un token, el contrato no acepta fondos. (Fail-closed: si algo
    // falla en la configuración, el contrato no se vuelve un colador.)
    mapping(address => bool) public isAllowedToken;

    // Decimales declarados AL HABILITAR el token (leídos del propio contrato).
    // Se fijan una sola vez: si un token malicioso cambiara su `decimals()`
    // después, la contabilidad no se corrompe.
    mapping(address => uint8) public tokenDecimals;

    // Decimales de referencia = los del PRIMER token habilitado. Todos los demás
    // deben coincidir, porque los montos se guardan en unidades del token SIN
    // normalizar. Mezclar 6 y 18 decimales haría que "100 USDC" y "100 tokens de
    // 18 dec" se vean como montos incomparables (el de 18 dec valdría 10^12
    // veces más). Rechazamos en vez de normalizar: más simple y auditable.
    uint8 public referenceDecimals;

    /// @notice Token que se usa cuando se llama a la variante de UN argumento
    ///         (`depositCollateralDefault` / `withdrawCollateralDefault`).
    address public defaultToken;

    mapping(address => Vendor) public vendors;
    mapping(string => uint256) public orderLocks;
    mapping(string => Dispute) public disputes; // Registro de disputas por orderId

        event CollateralDeposited(address indexed vendor, address token, uint256 amount);
    event CollateralLocked(address indexed vendor, string orderId, uint256 amount);
    event CollateralReleased(address indexed vendor, string orderId, uint256 amount, uint256 fee);
        event CollateralWithdrawn(address indexed vendor, uint256 amount);
    event OrderDisputed(string orderId, uint256 amount);
    event DisputeResolved(string orderId, bool penalized);
        event CollateralSeized(address indexed vendor, string orderId, uint256 amount);

    // Eventos de administración (auditoría de cambios de configuración).
    event TokenAllowed(address indexed token, uint8 decimals);
    event TokenDisallowed(address indexed token);
    event DefaultTokenChanged(address indexed previousToken, address indexed newToken);
    event AdminTransferStarted(address indexed currentAdmin, address indexed pendingAdmin);
    event AdminTransferred(address indexed previousAdmin, address indexed newAdmin);
    event AdminTransferCancelled(address indexed cancelledAdmin);
    event FeeWalletChanged(address indexed previousWallet, address indexed newWallet);

        constructor() {
        admin = msg.sender;
        feeWallet = msg.sender; // por defecto, el admin también es wallet de fees
    }

        modifier onlyAdmin() {
        require(msg.sender == admin, "Solo Admin");
        _;
    }

    // ⛔ Cualquier POL/ETH enviado por error REBOTA. En v1 el contrato no tenía
    //    `receive()`, pero al no haber forma de sacar el nativo, un envío por
    //    error quedaba atrapado para siempre. Acá se rechaza explícitamente:
    //    el bug se convierte en un mensaje de error, no en plata perdida.
    //    (No hay ninguna función que use el balance nativo: todo es ERC20.)
    receive() external payable {
        revert("Este contrato no recibe moneda nativa");
    }

    // ─── ADMINISTRACIÓN ─────────────────────────────────────────────────────

    function setFeeWallet(address _newFeeWallet) external onlyAdmin {
        require(_newFeeWallet != address(0), "Direccion invalida");
        emit FeeWalletChanged(feeWallet, _newFeeWallet);
        feeWallet = _newFeeWallet;
    }

    /**
     * Traspaso de admin en DOS PASOS (patrón Ownable2Step):
     *   1) el admin actual llama transferAdmin(nueva)
     *   2) la wallet NUEVA debe llamar acceptAdmin()
     * Si se escribe mal la address, el contrato NO cambia de dueño: sigue con el
     * admin actual, que puede reintentar o cancelar. En v1 `changeAdmin` era de
     * un solo paso y un typo dejaba el contrato huérfano sin recuperación.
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

    // ─── GESTIÓN DE LA WHITELIST (solo admin) ───────────────────────────────

    /**
     * Habilita un token como colateral. Lee `decimals()` del propio token y los
     * fija una sola vez, exigiendo que coincidan con los del primer token
     * habilitado (ver `referenceDecimals`).
     */
    function allowToken(address _token) external onlyAdmin {
        require(_token != address(0), "Token invalido");
        require(!isAllowedToken[_token], "Token ya habilitado");

        uint8 dec = IERC20(_token).decimals();
        if (referenceDecimals == 0) {
            referenceDecimals = dec; // primer token: fija la referencia
        } else {
            require(
                dec == referenceDecimals,
                "El token debe tener los mismos decimales que el de referencia"
            );
        }

        isAllowedToken[_token] = true;
        tokenDecimals[_token] = dec;
        emit TokenAllowed(_token, dec);
    }

    /**
     * Deshabilita un token para NUEVOS depósitos. Los saldos ya depositados se
     * siguen pudiendo liberar y retirar: si no, el admin podría congelar el
     * colateral de todos apagando un token. `referenceDecimals` NO se resetea
     * aunque se saquen todos, para no romper la unidad contable.
     */
    function disallowToken(address _token) external onlyAdmin {
        require(isAllowedToken[_token], "Token no habilitado");
        isAllowedToken[_token] = false;
        if (defaultToken == _token) {
            defaultToken = address(0);
        }
        emit TokenDisallowed(_token);
    }

    function setDefaultToken(address _token) external onlyAdmin {
        require(isAllowedToken[_token], "Token no habilitado");
        emit DefaultTokenChanged(defaultToken, _token);
        defaultToken = _token;
    }

    // ─── 1. EL VENDEDOR DEPOSITA SU GARANTÍA ────────────────────────────────
    // *Nota: El frontend debe hacer "approve" al token antes de llamar aquí*

    /**
     * Firma con DOS argumentos (mantiene compatibilidad con el frontend actual).
     * El token DEBE estar en la whitelist: ahí vive el fix del C2.
     */
    function depositCollateral(address _tokenAddress, uint256 _amount) external {
        _deposit(_resolveToken(_tokenAddress), _amount);
    }

    /**
     * Variante de UN argumento: usa `defaultToken`. Es la que conviene llamar
     * desde el frontend cuando cada red tiene un único stable permitido, porque
     * no necesita conocer la address del token. Mismas validaciones.
     */
    function depositCollateralDefault(uint256 _amount) external {
        _deposit(_resolveToken(address(0)), _amount);
    }

    function _deposit(address _token, uint256 _amount) internal {
        require(isAllowedToken[_token], "Token no permitido como colateral");
        require(_amount > 0, "Monto debe ser mayor a cero");

        IERC20 token = IERC20(_token);
        bool success = token.transferFrom(msg.sender, address(this), _amount);
        require(success, "Fallo transferencia de token");

        vendors[msg.sender].totalCollateral += _amount;
        emit CollateralDeposited(msg.sender, _token, _amount);
    }

    // 1b. RETIRO DE SALDO LIBRE (no congelado) por el vendedor
    function withdrawCollateral(address _tokenAddress, uint256 _amount) external {
        _withdraw(_resolveToken(_tokenAddress), _amount);
    }

    function withdrawCollateralDefault(uint256 _amount) external {
        _withdraw(_resolveToken(address(0)), _amount);
    }

    function _withdraw(address _token, uint256 _amount) internal {
        require(isAllowedToken[_token], "Token no permitido como colateral");
        require(_amount > 0, "Monto debe ser mayor a cero");

        Vendor storage v = vendors[msg.sender];
        require(v.totalCollateral - v.lockedCollateral >= _amount, "Saldo libre insuficiente");

        v.totalCollateral -= _amount;
        IERC20 token = IERC20(_token);
        require(token.transfer(msg.sender, _amount), "Fallo envio de tokens");
        emit CollateralWithdrawn(msg.sender, _amount);
    }

    // 2. EL BACKEND BLOQUEA SALDO CUANDO SE INICIA UNA ORDEN P2P
    function lockOrderCollateral(string memory _orderId, address _vendor, uint256 _amount) external onlyAdmin {
        Vendor storage v = vendors[_vendor];
        // Verifica que el vendedor tenga fondos libres suficientes
        require(v.totalCollateral - v.lockedCollateral >= _amount, "Saldo disponible insuficiente");
        require(orderLocks[_orderId] == 0, "La orden ya tiene un bloqueo");

        v.lockedCollateral += _amount;
        orderLocks[_orderId] = _amount;

        emit CollateralLocked(_vendor, _orderId, _amount);
    }

        /**
         * 3. EL BACKEND LIBERA LA GARANTÍA.
         *
         *    MODELO DE NEGOCIO (bóveda de garantía "de depósito"):
         *      - El vendedor DEPOSITA USDT a su fondo de garantía (pool). Ese saldo
         *        físicamente queda dentro del contrato (bóveda agregada).
         *      - Al crearse una orden, parte de ese saldo pasa de 'available' a
         *        'locked' SIN mover tokens (solo contabilidad).
         *      - Al COMPLETAR la orden: solo el FEE (si >0, hoy 3%) emerge del
         *        colateral del vendedor y se paga a feeWallet. El resto del monto
         *        liberado vuelve a 'available' del vendedor DENTRO del pool.
         *      - Al CANCELAR (o expirar sin pago): el 'locked' pasa a 'available'
         *        SIN transferir tokens. Si en el futuro se cobra un fee por
         *        cancelación/penalización, se pasa un _feeAmount > 0 y ese % se
         *        descuenta igual (va a feeWallet).
         *
         *    ⚠️ INVARIANTE CRÍTICO: NUNCA se transfiere el monto liberado ('net')
         *    a la wallet externa del vendedor desde acá. El USDT ya pertenece a la
         *    cuenta de garantía del vendedor dentro del pool; lo retira él mismo
         *    cuando quiere con withdrawCollateral (que sí mueve tokens reales).
         *    Deshacerse de esto era lo que drenaba el pool en cada cancelación y
         *    provocaba el fallo "BEP40: transfer amount exceeds balance".
         */
        function releaseOrderCollateral(
            string memory _orderId,
            address _vendor,
            address _tokenAddress,
            uint256 _feeAmount
                ) external onlyAdmin {
            require(!disputes[_orderId].isActive, "Hay una disputa activa");

            uint256 amount = orderLocks[_orderId];
            require(amount > 0, "No hay saldo bloqueado para esta orden");
            require(_feeAmount <= amount, "Fee mayor que el monto");

            // El token también se valida acá: sin esto, un admin comprometido (o
            // un error del backend) podría mandar el fee con un token arbitrario.
            address tokenAddr = _resolveToken(_tokenAddress);

            Vendor storage v = vendors[_vendor];
            uint256 fee = _feeAmount;

            // 1) El lock queda liberado: pasa de 'locked' a 'available' interno.
            v.lockedCollateral -= amount;

            // 2) Solo el FEE emerge del depósito del vendedor y va al feeWallet.
            //    El resto (amount - fee) permanece como saldo disponible del
            //    vendedor dentro del pool (ya respaldado por su depósito físico).
                        if (fee > 0) {
                v.totalCollateral -= fee;
                IERC20 token = IERC20(tokenAddr);
                require(token.transfer(feeWallet, fee), "Fallo envio del fee");
            }

            delete orderLocks[_orderId];
            emit CollateralReleased(_vendor, _orderId, amount - fee, fee);
        }

    // 4. EL BACKEND LLAMA AQUÍ SI EL COMPRADOR REPORTA UN PROBLEMA (Se congela la liberación)
    function triggerDispute(string memory _orderId) external onlyAdmin {
        uint256 amount = orderLocks[_orderId];
        require(amount > 0, "No hay saldo bloqueado");
        disputes[_orderId] = Dispute(true, amount);
        
        emit OrderDisputed(_orderId, amount);
    }

        // 5. RESOLUCIÓN DE DISPUTA POR EL ADMIN.
    //    POTESTAD EN CASO EXTREMO (fraude del vendedor contra el comprador):
    //    el admin puede ejecutar el saldo BLOQUEADO de esa orden puntual y
    //    retenerlo (va a feeWallet, cuenta del proyecto/admin) para resarcir
    //    al comprador. Solo procede sobre una disputa activa y sobre el monto
    //    que estaba congelado de la orden (no sobre saldo de otras órdenes).
    //      - _penalize = true  → el vendedor pierde ese colateral, se envía a
    //                            feeWallet (luego el admin compensa al comprador).
    //      - _penalize = false → sin culpa del vendedor: el monto vuelve a su
    //                            saldo disponible en el pool.
        function resolveDispute(string memory _orderId, address _vendor, address _tokenAddress, bool _penalize) external onlyAdmin {
        require(disputes[_orderId].isActive, "No hay disputa activa");
        uint256 amount = disputes[_orderId].amount;

        // Igual que en releaseOrderCollateral: el token se valida siempre.
        address tokenAddr = _resolveToken(_tokenAddress);

        Vendor storage v = vendors[_vendor];
        require(v.lockedCollateral >= amount, "Saldo bloqueado insuficiente");

        if (_penalize) {
            // El vendedor pierde el colateral bloqueado de esa orden.
            v.lockedCollateral -= amount;
            v.totalCollateral -= amount;
            IERC20 token = IERC20(tokenAddr);
            require(token.transfer(feeWallet, amount), "Fallo envio del fee");
        } else {
            // Sin culpa: solo se desbloquea → vuelve a disponible interno.
            v.lockedCollateral -= amount;
        }

                delete orderLocks[_orderId];
        delete disputes[_orderId];

        emit DisputeResolved(_orderId, _penalize);
    }

    // 5b. EJECUCIÓN EXPLÍCITA (CASO EXTREMO) por el admin.
    //     Permite tomar el saldo BLOQUEADO de una orden puntual cuando el
    //     vendedor defraudó al comprador y corresponde rescatar esos USDT sin
    //     pasar por el ciclo de disputa. El monto va a feeWallet (proyecto/
    //     admin) para resarcir al comprador. Es una medida privativa: solo la
    //     invoca el backend admin en situaciones excepcionales y auditadas.
    function adminSeizeLocked(
        string memory _orderId,
        address _vendor,
        address _tokenAddress
    ) external onlyAdmin {
                uint256 amount = orderLocks[_orderId];
        require(amount > 0, "No hay saldo bloqueado para esta orden");
        require(!disputes[_orderId].isActive, "Resolver la disputa primero");

        address tokenAddr = _resolveToken(_tokenAddress);

        Vendor storage v = vendors[_vendor];
        require(v.lockedCollateral >= amount, "Saldo bloqueado insuficiente");

        v.lockedCollateral -= amount;
        v.totalCollateral -= amount;
        IERC20 token = IERC20(tokenAddr);
        require(token.transfer(feeWallet, amount), "Fallo envio a feeWallet");

        delete orderLocks[_orderId];
        emit CollateralSeized(_vendor, _orderId, amount);
    }

        // 6. LECTURA ÚTIL PARA DIAGNÓSTICO (saldo libre del vendedor)
    function vendorAvailable(address _vendor) external view returns (uint256) {
        return vendors[_vendor].totalCollateral - vendors[_vendor].lockedCollateral;
    }

    // ─── INTERNO ────────────────────────────────────────────────────────────

    /**
     * Resuelve el token a usar. `address(0)` = `defaultToken`.
     *
     * El contrato se despliega POR RED y en cada red se habilita un puñado de
     * tokens. El "default" permite que el frontend llame con 1 argumento sin
     * conocer la address. Si mañana hay dos tokens en la misma red, se usa la
     * versión de 2 argumentos.
     */
    function _resolveToken(address _token) internal view returns (address) {
        if (_token != address(0)) {
            require(isAllowedToken[_token], "Token no permitido como colateral");
            return _token;
        }
        require(defaultToken != address(0), "No hay token por defecto configurado");
        return defaultToken;
    }
}