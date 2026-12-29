import { RequestContext } from "../data/providers/RequestContext.js";
import { Provider } from "../data/providers/Provider.js";
import { Identity } from "./models/Identity.js";
import { UserToken } from "./models/UserToken.js";

export type IdentityProviderForm = {
  type: "redirect" | "email";
  httpMethod: "GET" | "POST";
  /**
   * Could replace FormType here with a more generic "fields" array, but that would require a lot of changes to the
   * frontend.
   */
  // fields?: Array<{}>;
  /**
   * Redirect URL that the Frontend will redirect to on auth (typically used by SSO providers).
   */
  redirectUrl?: string;
  /**
   * URL or path to icon/logo to represent the login method.
   */
  icon?: string;
};

export type IdentityProviderParams = {
  /**
   * Unique key to identify the auth provider by programmatically.
   */
  key: string;
  /**
   * Type of auth provider. If undefined, the frontend will not display the auth provider.
   */
  form?: IdentityProviderForm;

  [key: string]: any;
};

export type LoginResult =
  | {
      status: "ok";
      identity: Identity;
    }
  | {
      status: "error";
      /**
       * Message displayed to user to explain why the login failed (e.g. in case of missing permissions)
       */
      message: string;
    }
  | {
      /**
       * In case the login process is still ongoing but the provider still needs to provide some sort of feedback.
       * e.g. in the case of magic link, the user has been sent an email but has not yet clicked the link.
       */
      status: "info";
      message: string;
    };

export interface IdentityProvider extends Provider {
  /**
   * Provide whichever parameters the frontend needs to perform the authentication process.
   */
  params(ctx: RequestContext): Promise<IdentityProviderParams>;

  /**
   * Optional: begin a login when the user picks this provider, and return the
   * URL to send the browser to, or null if it cannot be started. Use it instead
   * of `form.redirectUrl` when building the URL is costly (e.g. a remote call),
   * since params() runs on every load of the login page.
   */
  startLogin?(ctx: RequestContext): Promise<string | null>;

  /**
   * Method to handle the form submission (if there is one)
   * @param headers
   */
  getIdentity(ctx: RequestContext): Promise<LoginResult>;

  /**
   * Optional non-interactive path: establish identity from a presented bearer
   * token rather than an interactive login flow.
   * Providers that don't support bearer-token auth leave this undefined.
   * Implementations MUST fully validate the token (signature, issuer, audience,
   * client id, expiry) before returning an "ok" result.
   */
  getIdentityFromToken?(
    token: string,
    ctx: RequestContext
  ): Promise<LoginResult>;

  /**
   * Optional non-interactive path: establish the caller from the request
   * itself, e.g. from a header set by a trusted proxy in front of Gram.
   * It is only called for requests that no bearer token authenticated.
   * It must return null if the request carries no credential it handles.
   * Implementations must only trust request data that clients cannot forge.
   */
  authenticateRequest?(ctx: RequestContext): Promise<UserToken | null>;
}
