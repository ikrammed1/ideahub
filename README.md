<<<<<<< HEAD
# IdeaHub

IdeaHub serves its frontend from Express and stores accounts, ideas, votes,
comments, and sessions in PostgreSQL.

## Run locally

1. Copy `.env.example` to `.env` and set the PostgreSQL connection values and a
   private `SESSION_SECRET` of at least 32 bytes.
2. Ensure PostgreSQL is running and the configured database already contains
   the `users`, `ideas`, `votes`, and `comments` tables used by this project.
3. In PowerShell, start the app with:

   ```powershell
   npm.cmd install
   npm.cmd run dev
   ```

   The website is served on port 3000 by default; PostgreSQL usually listens on
   port 5432. The values can be changed independently in `.env`.

## Create the first administrator

Public registration only creates member accounts. To create the first admin,
provide details only for the current PowerShell session and run the one-time
bootstrap command:

```powershell
$env:ADMIN_EMAIL = Read-Host "Admin email"
$env:ADMIN_USERNAME = Read-Host "Admin username"
$env:ADMIN_FULL_NAME = Read-Host "Admin full name"
$password = Read-Host "Admin password (12 or more characters)" -AsSecureString
$env:ADMIN_PASSWORD = [System.Net.NetworkCredential]::new("", $password).Password
try {
  npm.cmd run admin:create
} finally {
  Remove-Item Env:ADMIN_EMAIL, Env:ADMIN_USERNAME, Env:ADMIN_FULL_NAME, Env:ADMIN_PASSWORD -ErrorAction SilentlyContinue
  Remove-Variable password -ErrorAction SilentlyContinue
}
```

The command hashes the password, creates an admin only if none exists, and
does not print or store the supplied password.

## Tests

`npm.cmd test` runs a PostgreSQL-backed integration test. It creates uniquely
named temporary member/admin records and removes those test records afterward.
Run it only against a development database, never production.
=======
# ideahub
>>>>>>> e0256650918b0c92102247e24b698f438ec468de
