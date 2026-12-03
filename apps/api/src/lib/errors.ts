export class AppError extends Error {
  constructor(
    message: string,
    readonly statusCode = 400,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export function notFound(entity: string) {
  return new AppError(`${entity} não encontrado`, 404);
}

export function badRequest(message: string) {
  return new AppError(message, 400);
}
