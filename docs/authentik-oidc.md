# OIDC configuration with Authentik

This guide connects YardDog to Authentik using OpenID Connect. It uses these example addresses; replace them with your
own:

- YardDog: `https://yarddog.example.com`
- Authentik: `https://authentik.example.com`

Use `yarddog` as the Authentik application slug and `authentik` as YardDog's provider name. The examples below depend on
those choices. YardDog must use HTTPS, and both the browser and the YardDog server must be able to reach Authentik.

## Create the Authentik application and provider

In Authentik's **Admin interface**, open **Applications → Applications → New Application**. The combined wizard creates
both the application and its provider.

1. Name the application **YardDog** and give it the slug `yarddog`.
2. Choose **OAuth2/OIDC** (called **OAuth2/OpenID Provider** in some versions).
3. Use a **confidential** client and the normal authorization flow. YardDog uses the authorization code flow with PKCE.
4. Add this exact redirect URI, without a trailing slash:

   ```text
   https://yarddog.example.com/auth/oidc/authentik/callback
   ```

5. Keep the default issuer mode, **Each provider has a different issuer, based on the application slug**.
6. Select a **Signing Key** so that Authentik signs its tokens, normally with RS256.
7. Select the `openid`, `profile` and `email` scope mappings. The default `profile` mapping includes Authentik group
   names in the `groups` claim.
8. If the provider has an **Include claims in ID token** option, enable it. YardDog reads the user's identity and groups
   from the ID token.
9. **Leave the Encryption Key unset.** YardDog supports signed ID tokens, but does not currently configure JWE
   decryption. Selecting an encryption key makes login fail even though signing is configured correctly.
10. Create the application, then copy the provider's **Client ID** and **Client Secret**.

The `offline_access` scope is unnecessary: YardDog creates its own eight-hour login sessions and does not use refresh
tokens.

## Control access in Authentik

Create groups such as `yarddog-users` and `yarddog-admins`, assign people to them, and bind those groups or individual
users to the YardDog application under **Policy / Group / User Bindings**. These bindings decide who Authentik allows to
enter the application; YardDog's role mappings separately decide what they may do.

## Add Authentik to YardDog

Log in to YardDog with a local administrator and open **Authentication** at `/admin/auth`. Add an OIDC provider with:

| Field | Value |
| --- | --- |
| Name | `authentik` |
| Label | `Authentik` |
| Issuer | `https://authentik.example.com/application/o/yarddog/` |
| Client ID | The client ID from Authentik |
| Client secret | The client secret from Authentik |
| Scopes | `openid profile email` |
| Groups claim | `groups` |
| Username claim | `preferred_username` |
| Name claim | `name` |
| Email claim | `email` |
| Logout | `standard` to end the Authentik session too, or `none` to end only YardDog's session |
| Allow insecure HTTP | Off |
| Additional authorize parameters | Empty |

The issuer must exactly match the `issuer` in Authentik's discovery document, including its trailing slash:

```bash
curl --fail https://authentik.example.com/application/o/yarddog/.well-known/openid-configuration
```

Run that check from the YardDog host as well as from a browser if connectivity is uncertain. **Try it** in YardDog checks
that discovery works; a complete login checks the credentials, callback and token validation.

## Map Authentik groups to YardDog roles

Open **Roles** at `/admin/roles` and add mappings such as:

- Provider `authentik`, group `yarddog-admins` → role `administrators`.
- Provider `authentik`, group `yarddog-users` → role `global-viewers`.

Group names must match exactly. Keep a local administrator available until an Authentik administrator login has been
tested. Provider groups are captured at login, so log out and back in after changing group membership or mappings.

## Test the login

Open YardDog in a private browser window, choose **Authentik**, and log in as a member of `yarddog-admins`. Confirm that
the administrator pages are available.

### `JWE decryption is not configured`

A generic refusal page hides provider errors from the browser. The container log shows the specific failure:

```bash
docker compose logs --since 15m yarddog
```

If it contains:

```text
ClientError: unsupported operation
code: 'OAUTH_UNSUPPORTED_OPERATION'
cause: UnsupportedOperationError: JWE decryption is not configured
```

then Authentik's **Encryption Key** is selected. Edit the provider under **Applications → Providers**, clear that field,
and save. Do not remove the **Signing Key**. Start a fresh login instead of reloading the callback: its authorization
code and pending-login state have already been consumed.

Other useful checks are:

- **Redirect mismatch:** compare the registered redirect URI character-for-character with the callback above.
- **Issuer validation failure:** copy the `issuer` from the discovery document exactly.
- **Successful login followed by `403`:** check the ID token's `groups` claim and YardDog's group-to-role mappings.
- **Discovery or token request failure:** make sure the YardDog container can reach Authentik directly, without an
  interactive proxy or firewall challenge.

See Authentik's [OAuth2 provider documentation](https://docs.goauthentik.io/add-secure-apps/providers/oauth2/) and
[property-mapping documentation](https://docs.goauthentik.io/add-secure-apps/providers/property-mappings/) for more
detail about issuer modes, signing, encryption and scope mappings.
