const ADMIN_ROLES = new Set(["site-admin", "org-admin", "super-admin"]);

export const isAdminRole = (role) => ADMIN_ROLES.has(role);

export const requireRoles = (roles) => {
  const allowed = new Set(roles);

  return (req, res, next) => {
    const role = req.auth?.role;
    if (!role || !allowed.has(role)) {
      return res.status(403).json({
        error: "Forbidden",
        message: "You do not have permission for this action.",
        requestId: req.requestId
      });
    }

    return next();
  };
};
