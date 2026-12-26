import { login } from "./actions";

export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main className="login">
      <h1>Shorts Poster</h1>
      {error && <p className="alert bad" role="alert">That login didn’t work.</p>}
      <form action={login} className="card stack">
        <label>Email<input name="email" type="email" autoComplete="username" required /></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
        <button className="primary">Log in</button>
      </form>
    </main>
  );
}
