export class AppError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
  }
}

export function badRequest(message, code = "BAD_REQUEST") {
  return new AppError(400, code, message);
}

export function notFound(message = "资源不存在") {
  return new AppError(404, "NOT_FOUND", message);
}
