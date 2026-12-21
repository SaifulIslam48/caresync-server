export const notFound = (req, res) =>
  res.status(404).json({ success: false, message: `Route not found: ${req.method} ${req.originalUrl}` });

export const errorHandler = (err, req, res, next) => {
  let status = err.status || 500;
  let message = err.message;
  if (err.name === 'ValidationError') { status = 400; message = Object.values(err.errors).map((e) => e.message).join(', '); }
  else if (err.name === 'CastError') { status = 400; message = 'Invalid id or value'; }
  else if (err.code === 11000) { status = 409; message = 'This record already exists'; }
  else if (!err.status) { console.error(err); message = 'Something went wrong on the server'; }
  res.status(status).json({ success: false, message, code: typeof err.code === 'string' ? err.code : undefined });
};
