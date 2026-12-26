/** Client for operations and for URLs read inside the Docker network. */
export const INTERNAL_S3_CLIENT = Symbol('INTERNAL_S3_CLIENT');
/** Client used only to sign URLs opened by clients outside the network. */
export const PUBLIC_S3_CLIENT = Symbol('PUBLIC_S3_CLIENT');
