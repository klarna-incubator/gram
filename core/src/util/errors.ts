export class NotFoundError extends Error {
  constructor() {
    super();

    // Set the prototype explicitly.
    Object.setPrototypeOf(this, NotFoundError.prototype);
  }
}

export class InvalidInputError extends Error {
  constructor(msg: string) {
    super(msg);

    // Set the prototype explicitly.
    Object.setPrototypeOf(this, InvalidInputError.prototype);
  }
}

export class NotAuthenticatedError extends Error {
  constructor(msg: string) {
    super(msg);

    // Set the prototype explicitly.
    Object.setPrototypeOf(this, NotAuthenticatedError.prototype);
  }
}

/**
 * The request conflicts with existing state, e.g. an identical document is
 * already attached. `details` is returned to the client (never document content).
 */
export class ConflictError extends Error {
  constructor(msg: string, public details: Record<string, unknown> = {}) {
    super(msg);

    // Set the prototype explicitly.
    Object.setPrototypeOf(this, ConflictError.prototype);
  }
}
