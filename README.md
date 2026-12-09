# RoomSyncV2

## Run locally

Start MySQL with the `hostel` database, then set these variables in PowerShell before starting the app:

```powershell
$env:DB_URL = "jdbc:mysql://localhost:3306/hostel"
$env:DB_USERNAME = "root"
$env:DB_PASSWORD = "<your local MySQL password>"
$env:ADMIN_KEY = "<your admin key>"
.\mvnw.cmd spring-boot:run
```

Open `http://localhost:8080`.
