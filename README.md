# ContestPub

A contest, quiz and tech-news platform played with free credits.

Live: https://contest-pub.vercel.app

## Features
- Live and upcoming contests with tickets and winner draws
- Quizzes with answer review and a leaderboard
- Tech news, community comments and private messages
- Email verification and password reset
- Admin panel for contests, quizzes, news and moderation
- Gemini chatbot and four themes

## Stack
React + Vite (Vercel), Node + Express (Render), Postgres (Supabase), Brevo email.

## Run locally
1. `cd backend && npm install`, then set `DATABASE_URL`, `JWT_SECRET` and `ADMIN_PASSWORD` in `backend/.env`.
2. `npm start`
3. `cd frontend && npm install`, set `VITE_API_URL=http://localhost:5000` in `.env.local`, then `npm run dev`.

Optional backend variables: `GEMINI_API_KEY`, `BREVO_API_KEY`, `SENDER_EMAIL`, `ADMIN_PHONE`.

## Tests
`TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/testdb npm test` inside `backend`.
