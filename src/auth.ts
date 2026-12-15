import NextAuth from "next-auth";
import GitHub from "next-auth/providers/github";
import { isAllowedLogin } from "@/lib/auth/allowlist";

// Reads AUTH_SECRET, AUTH_GITHUB_ID and AUTH_GITHUB_SECRET from the environment.
export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [GitHub],
  pages: { signIn: "/login", error: "/login" },
  callbacks: {
    // Gate 1: refuse the sign-in itself for any other account.
    signIn({ profile }) {
      return isAllowedLogin(profile?.login, process.env.ALLOWED_GITHUB_LOGIN);
    },
    jwt({ token, profile }) {
      if (profile?.login) token.login = profile.login;
      return token;
    },
    session({ session, token }) {
      (session.user as { login?: unknown }).login = token.login;
      return session;
    },
    // Gate 2: every request re-checks the login stored in the session.
    authorized({ auth }) {
      const login = (auth?.user as { login?: unknown } | undefined)?.login;
      return isAllowedLogin(login, process.env.ALLOWED_GITHUB_LOGIN);
    },
  },
});
