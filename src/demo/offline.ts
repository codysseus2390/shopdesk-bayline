// Deliberate deny-by-default: a portfolio demo never sends data to providers.
export const disabledProviderFetch: typeof fetch = async () => {
  throw new Error("External connections are disabled for the portfolio demo.");
};
