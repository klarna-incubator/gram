/**
 * POST /api/v1/auth/start?provider=<key>
 * @exports {function} handler
 */
import IdentityProviderRegistry from "@gram/core/dist/auth/IdentityProviderRegistry.js";
import { Request, Response } from "express";

export default async function startLogin(req: Request, res: Response) {
  const provider = IdentityProviderRegistry.get(req.query.provider as string);
  if (!provider?.startLogin) {
    res.sendStatus(400);
    return;
  }

  const redirectUrl = await provider.startLogin({ currentRequest: req });
  if (!redirectUrl) {
    res.sendStatus(502);
    return;
  }

  res.json({ redirectUrl });
}
