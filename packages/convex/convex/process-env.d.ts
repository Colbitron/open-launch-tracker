// The Convex runtime gives functions the deployment's environment variables
// as process.env, without the rest of Node's process object, so only that
// is declared (convex/tsconfig.json leaves out Node's types on purpose).
// Convex does not push this file: its name has more than one dot.
declare global {
  const process: { readonly env: Readonly<Record<string, string | undefined>> };
}

export {};
