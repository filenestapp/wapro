/**
 * The login page is shown at the address the person opened, for example a link from the extension to
 * /billing. That page opens after the sign-in. /login itself and the start address open the dashboard.
 */
export const pageAfterSignIn = ({ pathname, search }: { pathname: string; search: string }): string => {
  // More than one slash at the start would name another host.
  const page = `/${pathname.replace(/^[/\\]+|[/\\]+$/g, '')}`;
  return page === '/' || page === '/login' ? '/dashboard' : `${page}${search}`;
};
