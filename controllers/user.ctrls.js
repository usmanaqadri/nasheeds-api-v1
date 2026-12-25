const db = require("../models");

const {
  generateToken,
  verifyGoogleToken,
} = require("../utils/helperFuncs");

const auth = async (req, res) => {
  const { code } = req.body;

  if (typeof code !== "string" || !code.trim()) {
    return res.status(400).json({
      message: "Authorization code is required",
    });
  }

  try {
    const googleUser = await verifyGoogleToken(code);

    const dbUser = await db.User.findOneAndUpdate(
      {
        googleId: googleUser.sub,
      },
      {
        $setOnInsert: {
          googleId: googleUser.sub,
          email: googleUser.email,
          name: googleUser.name,
          admin: false,
        },
      },
      {
        upsert: true,
        returnDocument: "after",
        runValidators: true,
        setDefaultsOnInsert: true,
      }
    );

    const userObj = {
      ...dbUser.toObject(),
      picture: googleUser.picture,
      firstName: googleUser.given_name,
    };

    const token = generateToken(userObj);

    return res.status(200).json({ token });

  } catch (err) {
    console.error("Authentication failed:", err.message);

    return res.status(401).json({
      message: "Authentication failed",
    });
  }
};

const me = (req, res) => {
  return res.status(200).json({
    user: {
      _id: req.user._id,
      name: req.user.name,
      email: req.user.email,
      admin: req.user.admin === true,
    },
  });
};

module.exports = {
  auth,
  me,
};