// A failure that is safe to describe to the client
export class PreviewError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}
