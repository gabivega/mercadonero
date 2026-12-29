import express from "express";
const router = express.Router();
import verifyAuth from "../middleware/verifyAuth.js";
import attachUser from "../middleware/attachUser.js";
import {
  createProductReview,
  createUserReview,
  getOrderReviews,
  getProductReviews,
  getUserReviews,
} from "../controllers/reviewController.js";

// Rutas protegidas (requieren sesión)
router.post("/product", verifyAuth, attachUser, createProductReview);
router.post("/user", verifyAuth, attachUser, createUserReview);
router.get("/order/:orderId", verifyAuth, attachUser, getOrderReviews);

// Reseñas de un producto (públicas, para el detalle de producto)
router.get("/product/:productId", getProductReviews);

// Reseñas recibidas por un usuario/tienda (PÚBLICAS, para la página de tienda).
// Misma razón que `/api/user/public/:userId`: la página de tienda se comparte
// en redes y la reputación es un dato público (comentarios y recomendaciones,
// sin datos personales del autor más allá de su nombre/avatar público).
router.get("/user/:userId", getUserReviews);

export default router;
