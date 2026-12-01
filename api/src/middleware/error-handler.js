export const notFoundHandler = (req, res) => {
  return res.status(404).json({
    error: "Not Found",
    message: "Requested endpoint was not found.",
    requestId: req.requestId
  });
};

export const errorHandler = (error, req, res, next) => {
  if (res.headersSent) {
    return next(error);
  }

  console.error("Unhandled API error", {
    requestId: req.requestId,
    path: req.originalUrl,
    method: req.method,
    error
  });

  return res.status(500).json({
    error: "Internal Server Error",
    message: "An unexpected error occurred.",
    requestId: req.requestId
  });
};
