/**
 * Context workspace environment variable declarations.
 */
declare namespace NodeJS {
  interface ProcessEnv {
    /** Non-interactive mode: skip CLI confirmations ("1" | "true"). */
    C4A_ASSUME_YES?: string;

    /** Node.js standard environment. */
    NODE_ENV?: "development" | "production" | "test";
  }
}
