/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SHOPDESK_DEPLOYMENT_ENV?: string;
  readonly VITE_SHOPDESK_GIT_REF?: string;
  readonly VITE_SHOPDESK_GIT_SHA?: string;
}
