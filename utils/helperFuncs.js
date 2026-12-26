const jwt = require("jsonwebtoken");
const { OAuth2Client } = require("google-auth-library");
const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

const isAuthenticated = (req, res, next) => {
  if (req.session && req.session.user) {
    return next();
  }
  return res.status(401).json({ message: "Unauthorized" });
};

const verifyGoogleToken = async (code) => {
  if (typeof code !== "string" || !code.trim()) {
    throw new Error("Authorization code is required");
  }

  const response = await fetch(
    "https://oauth2.googleapis.com/token",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        redirect_uri: "postmessage",
        grant_type: "authorization_code",
      }),
    }
  );

  if (!response.ok) {
    throw new Error("Google token exchange failed");
  }

  const tokens = await response.json();

  if (!tokens.id_token) {
    throw new Error("Google ID token was not returned");
  }

  const ticket = await client.verifyIdToken({
    idToken: tokens.id_token,
    audience: process.env.GOOGLE_CLIENT_ID,
  });

  const payload = ticket.getPayload();

  if (
    !payload?.sub ||
    !payload.email ||
    payload.email_verified !== true
  ) {
    throw new Error("Invalid Google user identity");
  }

  return payload;
};

const generateToken = (user) => {
  return jwt.sign(
    {
      id: String(user._id),
      email: user.email,
      name: user.name,
      firstName: user.firstName,
      picture: user.picture,
      admin: user.admin === true,
    },
    process.env.JWT_SECRET,
    {
      algorithm: "HS256",
      expiresIn: "7d",
    }
  );
};

module.exports = { isAuthenticated, verifyGoogleToken, generateToken };
