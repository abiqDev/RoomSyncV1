# RoomSync

RoomSync is a Spring Boot application that serves the room status dashboard and its `/api` endpoints from one origin. It uses MySQL for room, semester, and student records.

## Run locally

Start MySQL and create/select the `hostel` database. Set the connection and admin key in the current shell, then run the app:

```powershell
$env:DB_URL = "jdbc:mysql://localhost:3306/hostel"
$env:DB_USERNAME = "root"
$env:DB_PASSWORD = "<your local MySQL password>"
$env:ADMIN_KEY = "<your admin key>"
.\mvnw.cmd spring-boot:run
```

Open `http://localhost:8080`.

## Deploy the full app with Railway

GitHub Pages can publish the static files, but it cannot run this Spring Boot API or connect directly to MySQL. Deploy the whole app as one service so the dashboard and API remain same-origin:

1. Push this repository to GitHub, then create a Railway project from that GitHub repository.
2. Add a Railway MySQL service to the project.
3. In the app service, set `DB_URL` to `jdbc:mysql://${{MySQL.MYSQLHOST}}:${{MySQL.MYSQLPORT}}/${{MySQL.MYSQLDATABASE}}`, `DB_USERNAME` to `${{MySQL.MYSQLUSER}}`, and `DB_PASSWORD` to `${{MySQL.MYSQLPASSWORD}}` (adjust `MySQL` if the database service has a different name).
4. Set `ADMIN_KEY` to a new, unique secret in Railway's service variables. Do not reuse a key committed to source control.
5. Deploy. Railway uses `Dockerfile` and `railway.json`; its generated domain serves the app and API together.

The Railway database starts empty. Before the dashboard can show data, import the existing database schema and the room/semester records into Railway MySQL. Use a private database export and import it through a database client; never commit a dump containing student information to GitHub. This repository does not contain an automatic schema migration or data transfer.

Railway's MySQL service provides connection variables for other services in the same project. See the [Railway MySQL guide](https://docs.railway.com/databases/mysql) and [Dockerfile build guide](https://docs.railway.com/builds/dockerfiles).
