import type { NextFunction, Response } from 'express';
import type { TUser } from '../../../models/User.ts';
import type { FrameworkRequest } from '../HttpServer.ts';
import { ForbiddenError, UnauthorizedError } from '../httpErrors.ts';
import AbstractMiddleware from './AbstractMiddleware.ts';
import type { GetUserByTokenAppInfo } from './GetUserByToken.ts';

/** @internal Role configuration is checked at registration and on direct use. */
export function isRoleList(roles: unknown): roles is string[] {
  return (
    Array.isArray(roles) &&
    roles.every((role) => typeof role === 'string' && role.trim().length > 0)
  );
}

class RoleMiddleware extends AbstractMiddleware {
  static get description() {
    return 'Check user role (user.roles property). If the user has no role then stop request and return error. OR logic (any role will pass user)';
  }

  static get requiresAuth() {
    return true;
  }

  async middleware(
    req: FrameworkRequest &
      GetUserByTokenAppInfo & { user: InstanceType<TUser> },
    _res: Response,
    next: NextFunction,
  ): // Base return type, so a subclass may still answer with a response.
  // biome-ignore lint/suspicious/noConfusingVoidType: Express middleware legitimately returns void or Response
  Promise<void | Response> {
    const { user } = req.appInfo;

    if (!user) {
      // Same meaning for the client as the Auth 401: log in first.
      throw new UnauthorizedError({
        code: 'AUTH001',
        i18nKey: 'middleware.role.userRequired',
        message: 'User should be provided',
      });
    }

    // A direct call or a mutated config can bypass the registration check.
    const roles =
      this.params && Object.hasOwn(this.params, 'roles')
        ? this.params.roles
        : undefined;
    if (
      !isRoleList(roles) ||
      !user.roles?.some((role: string) => roles.includes(role))
    ) {
      throw new ForbiddenError({
        code: 'NO_ACCESS',
        i18nKey: 'middleware.role.noAccess',
        message: 'You do not have access',
      });
    }
    return next();
  }
}

export default RoleMiddleware;
