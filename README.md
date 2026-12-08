# Run FFA
1. Install Node 20+ and PostgreSQL.
2. `createdb ffa && psql ffa -f schema.sql`
3. `cp .env.example .env` and edit it.
4. `npm install && npm start`, then open http://localhost:3000

Register a test student:
curl -X POST localhost:3000/api/register -H "content-type: application/json" -d '{"name":"Test","email":"t@ffa.cm","password":"password123","level":"OL","subjects":[1,2]}'

To open that student without an admin screen (run in psql ffa):
update users set approved=true, student_id='FFA-OL-2026-'||lpad(nextval('student_no')::text,4,'0') where email='t@ffa.cm';

## Update
Run `psql ffa -f update.sql`, copy the new lines from .env.example into .env, restart.
Admin page: /admin.html. To make an admin, sign up, then in psql:
update users set role='admin',approved=true where email='you@example.com';

Not built yet: teacher screens, full admin dashboard, past papers, quizzes, payments, notifications, GCE news, Zoom API.
