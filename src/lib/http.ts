import { NextResponse } from "next/server";
import { z } from "zod";
import { AuthError } from "./auth";
import {
  ProviderConfigurationError,
  ProviderUpstreamError,
} from "./providers/errors";

export function handleRouteError(err: unknown, fallbackMessage = "Request failed") {
  if (err instanceof AuthError) {
    return NextResponse.json({ error: err.message }, { status: err.statusCode });
  }
  if (err instanceof ProviderConfigurationError) {
    return NextResponse.json(
      {
        error: err.message,
        code: "provider_not_configured",
        provider: err.provider,
        missingEnvVars: err.missingEnvVars,
      },
      { status: err.statusCode },
    );
  }
  if (err instanceof ProviderUpstreamError) {
    return NextResponse.json(
      {
        error: err.message,
        code: "provider_upstream_error",
        provider: err.provider,
      },
      { status: err.statusCode },
    );
  }
  if (err instanceof z.ZodError) {
    return NextResponse.json(
      { error: "Validation failed", issues: err.issues },
      { status: 400 },
    );
  }
  return NextResponse.json(
    { error: err instanceof Error ? err.message : fallbackMessage },
    { status: 500 },
  );
}
