export class PayloadTooLargeError extends Error {
  constructor(msg: string) {
    super(msg);
    Object.setPrototypeOf(this, PayloadTooLargeError.prototype);
  }
}
