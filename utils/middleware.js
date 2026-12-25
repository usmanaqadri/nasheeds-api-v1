const jwt = require("jsonwebtoken");
const { User } = require("../models");

const authenticate = (required) => {
  return async (req, res, next) => {
    const authHeader = req.headers.authorization;

    req.user = null;

    // No credentials provided
    if (!authHeader) {
      if (required) {
        return res.status(401).json({
          message: "Not authorized",
        });
      }

      return next();
    }

    // Credentials provided but malformed
    if (!authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        message: "Invalid authorization header",
      });
    }

    try {
      const token = authHeader.slice(7).trim();

      const decoded = jwt.verify(
        token,
        process.env.JWT_SECRET,
        {
          algorithms: ["HS256"],
        },
      );

      if (!decoded.id) {
        return res.status(401).json({
          message: "Invalid token",
        });
      }

      const user = await User.findById(decoded.id)
        .select("-password");

      if (!user) {
        return res.status(401).json({
          message: "User no longer exists",
        });
      }

      req.user = user;

      return next();
    } catch (err) {
      return res.status(401).json({
        message: "Token invalid or expired",
      });
    }
  };
};

const protect = authenticate(true);
const optionalAuth = authenticate(false);

module.exports = {
  protect,
  optionalAuth,
};