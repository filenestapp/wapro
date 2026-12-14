declare module 'swagger-ui-dist/swagger-ui-bundle' {
  interface SwaggerUIRequest {
    headers: Record<string, string>;
  }

  interface SwaggerUIInstance {
    preauthorizeApiKey?: (securityDefinitionKey: string, value: string) => void;
  }

  interface SwaggerUIBundleFactory {
    (options: {
      spec: unknown;
      domNode: HTMLElement;
      deepLinking?: boolean;
      persistAuthorization?: boolean;
      presets?: unknown[];
      layout?: string;
      requestInterceptor?: (request: SwaggerUIRequest) => SwaggerUIRequest;
    }): SwaggerUIInstance;
    presets: {
      apis: unknown;
    };
  }

  const SwaggerUIBundle: SwaggerUIBundleFactory;
  export default SwaggerUIBundle;
}

declare module 'swagger-ui-dist/swagger-ui-standalone-preset' {
  const SwaggerUIStandalonePreset: unknown;
  export default SwaggerUIStandalonePreset;
}
