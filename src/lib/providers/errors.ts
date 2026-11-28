export class ProviderConfigurationError extends Error {
  public readonly statusCode = 424;
  public readonly missingEnvVars: string[];
  public readonly provider: string;

  constructor(
    message: string,
    provider: string,
    missingEnvVars: string[],
  ) {
    super(message);
    this.name = "ProviderConfigurationError";
    this.provider = provider;
    this.missingEnvVars = missingEnvVars;
  }
}

export class ProviderUpstreamError extends Error {
  public readonly statusCode: number;
  public readonly provider: string;

  constructor(message: string, provider: string, statusCode = 502) {
    super(message);
    this.name = "ProviderUpstreamError";
    this.provider = provider;
    this.statusCode = statusCode >= 400 && statusCode < 600 ? statusCode : 502;
  }
}
