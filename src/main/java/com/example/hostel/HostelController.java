package com.example.hostel;

import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
public class HostelController {

    private final JdbcTemplate jdbc;

    @Value("${app.admin-key}")
    private String adminKey;

    public HostelController(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    // Kira berapa orang dah check in setiap bilik, lepas tu tentukan status.
    // Orang dikira "ada dalam bilik" kalau check_in_at ada dan check_out_at kosong.
    private static final String STATUS_SQL = """
        SELECT r.room_no, r.block, r.floor, r.capacity,
               COUNT(s.matric) AS checked_in,
               CASE
                 WHEN COUNT(s.matric) = 0 THEN 'KOSONG'
                 WHEN COUNT(s.matric) >= r.capacity THEN 'PENUH'
                 ELSE 'SEORANG'
               END AS status
        FROM rooms r
        LEFT JOIN students s
          ON s.room_no = r.room_no
         AND s.semester = ?
         AND s.check_in_at IS NOT NULL
         AND s.check_out_at IS NULL
        WHERE (? = '' OR r.block = ?)
        GROUP BY r.room_no, r.block, r.floor, r.capacity
        ORDER BY r.room_no
        """;

    private boolean notAdmin(String key) {
        return !adminKey.equals(key);
    }

    private ResponseEntity<?> unauthorized() {
        return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                .body(Map.of("message", "Invalid admin key"));
    }

    private String activeSemester() {
        List<String> semesters = jdbc.queryForList(
                "SELECT code FROM semesters WHERE is_active = 1", String.class);
        return semesters.size() == 1 ? semesters.get(0) : null;
    }

    private ResponseEntity<?> noActiveSemester() {
        return ResponseEntity.status(HttpStatus.CONFLICT)
                .body(Map.of("message", "Exactly one active semester is required"));
    }

    // AWAM: status bilik sahaja, tiada nama pelajar.
    @GetMapping("/rooms")
    public ResponseEntity<?> rooms(@RequestParam(defaultValue = "") String block) {
        String semester = activeSemester();
        if (semester == null) return noActiveSemester();
        return ResponseEntity.ok(jdbc.queryForList(STATUS_SQL, semester, block, block));
    }

    // ADMIN: reveal only students currently checked into the selected room.
    @GetMapping("/rooms/{roomNo}/students")
    public ResponseEntity<?> roomStudents(@PathVariable String roomNo,
            @RequestHeader(value = "X-Admin-Key", required = false) String key) {
        if (notAdmin(key)) return unauthorized();
        String semester = activeSemester();
        if (semester == null) return noActiveSemester();
        return ResponseEntity.ok(jdbc.queryForList("""
            SELECT matric, name,
                   DATE_FORMAT(check_in_at, '%d/%m/%Y %H:%i') AS check_in_at,
                   remarks
            FROM students
            WHERE semester = ? AND room_no = ?
              AND check_in_at IS NOT NULL AND check_out_at IS NULL
            ORDER BY name, matric
            """, semester, roomNo.trim()));
    }

    @GetMapping("/term")
    public ResponseEntity<?> term() {
        String semester = activeSemester();
        return semester == null ? noActiveSemester() : ResponseEntity.ok(Map.of("code", semester));
    }

    // ADMIN: cari pelajar ikut matric.
    @GetMapping("/students/{matric}")
    public ResponseEntity<?> student(@PathVariable int matric,
            @RequestHeader(value = "X-Admin-Key", required = false) String key) {
        if (notAdmin(key)) return unauthorized();
        String semester = activeSemester();
        if (semester == null) return noActiveSemester();
        return studentRecord(semester, matric);
    }

    private ResponseEntity<?> studentRecord(String semester, int matric) {
        List<Map<String, Object>> rows = jdbc.queryForList(
            "SELECT matric, name, room_no, "
          + "DATE_FORMAT(check_in_at, '%d/%m/%Y %H:%i') AS check_in_at, "
          + "DATE_FORMAT(check_out_at, '%d/%m/%Y %H:%i') AS check_out_at, "
          + "remarks FROM students WHERE semester = ? AND matric = ?", semester, matric);
        if (rows.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(Map.of("message", "Student not found in the active semester"));
        }
        return ResponseEntity.ok(rows.get(0));
    }

    @Transactional
    @PatchMapping("/students/{matric}")
    public ResponseEntity<?> updateStudent(@PathVariable int matric, @RequestBody StudentUpdate update,
            @RequestHeader(value = "X-Admin-Key", required = false) String key) {
        if (notAdmin(key)) return unauthorized();
        if (matric < 1 || update == null || update.matric() == null || update.matric() < 1
                || update.name() == null || update.name().isBlank()
                || update.name().trim().length() > 150
                || update.roomNo() == null || update.roomNo().isBlank() || update.roomNo().trim().length() > 10
                || update.remarks() != null && update.remarks().trim().length() > 255) {
            return ResponseEntity.badRequest().body(Map.of("message", "Enter a valid name, matric number, room, and remarks."));
        }
        String semester = activeSemester();
        if (semester == null) return noActiveSemester();
        String roomNo = update.roomNo().trim();
        List<Map<String, Object>> rooms = jdbc.queryForList(
                "SELECT room_no, capacity FROM rooms WHERE room_no = ? FOR UPDATE", roomNo);
        if (rooms.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("message", "Room not found."));
        }
        Map<String, Object> room = rooms.get(0);
        String destination = (String) room.get("room_no");
        List<Map<String, Object>> students = jdbc.queryForList(
                "SELECT room_no, check_out_at FROM students WHERE semester = ? AND matric = ? FOR UPDATE",
                semester, matric);
        if (students.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("message", "Student not found in the active semester."));
        }
        Map<String, Object> student = students.get(0);
        if (!destination.equals(student.get("room_no")) && student.get("check_out_at") == null) {
            List<Integer> assigned = jdbc.queryForList(
                    "SELECT matric FROM students WHERE semester = ? AND room_no = ? "
                  + "AND check_out_at IS NULL FOR UPDATE", Integer.class, semester, destination);
            if (assigned.size() >= ((Number) room.get("capacity")).intValue()) {
                return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of("message", "Room is at capacity."));
            }
        }
        String remarks = update.remarks() == null || update.remarks().isBlank() ? null : update.remarks().trim();
        try {
            jdbc.update("UPDATE students SET matric = ?, name = ?, room_no = ?, remarks = ? WHERE semester = ? AND matric = ?",
                    update.matric(), update.name().trim(), destination, remarks, semester, matric);
        } catch (DuplicateKeyException duplicate) {
            return ResponseEntity.status(HttpStatus.CONFLICT)
                    .body(Map.of("message", "That matric number is already in this semester."));
        }
        return studentRecord(semester, update.matric());
    }

    // ADMIN: add a student to the active semester and an available room.
    @Transactional
    @PostMapping("/students")
    public ResponseEntity<?> addStudent(@RequestBody NewStudent student,
            @RequestHeader(value = "X-Admin-Key", required = false) String key) {
        if (notAdmin(key)) return unauthorized();
        if (student == null || student.matric() == null || student.matric() < 1
                || student.name() == null || student.name().isBlank() || student.name().trim().length() > 150
                || student.roomNo() == null || student.roomNo().isBlank() || student.roomNo().trim().length() > 10
                || student.remarks() != null && student.remarks().length() > 255) {
            return ResponseEntity.badRequest().body(Map.of("message", "Enter a valid matric number, name, and room"));
        }
        String semester = activeSemester();
        if (semester == null) return noActiveSemester();
        String roomNo = student.roomNo().trim();
        List<String> rooms = jdbc.queryForList(
                "SELECT room_no FROM rooms WHERE room_no = ? FOR UPDATE", String.class, roomNo);
        if (rooms.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(Map.of("message", "Room not found"));
        }
        List<Integer> assigned = jdbc.queryForList(
                "SELECT matric FROM students WHERE semester = ? AND room_no = ? "
              + "AND check_out_at IS NULL FOR UPDATE", Integer.class, semester, roomNo);
        if (!assigned.isEmpty()) {
            return ResponseEntity.status(HttpStatus.CONFLICT)
                    .body(Map.of("message", "Already Occupied"));
        }
        try {
            jdbc.update("""
                INSERT INTO students (semester, matric, name, room_no, check_in_at, check_out_at, remarks)
                VALUES (?, ?, ?, ?, IF(?, NOW(), NULL), NULL, ?)
                """, semester, student.matric(), student.name().trim(), roomNo,
                    student.checkInNow(), student.remarks() == null ? null : student.remarks().trim());
        } catch (DuplicateKeyException duplicate) {
            return ResponseEntity.status(HttpStatus.CONFLICT)
                    .body(Map.of("message", "That matric number is already in this semester"));
        }
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(Map.of("message", student.checkInNow() ? "Student added and checked in" : "Student added"));
    }

    // ADMIN: check in.
    @Transactional
    @PostMapping("/checkin/{matric}")
    public ResponseEntity<?> checkIn(@PathVariable int matric,
            @RequestHeader(value = "X-Admin-Key", required = false) String key) {
        if (notAdmin(key)) return unauthorized();
        String semester = activeSemester();
        if (semester == null) return noActiveSemester();
        List<Map<String, Object>> students = jdbc.queryForList(
                "SELECT room_no, check_in_at, check_out_at FROM students WHERE semester = ? AND matric = ?",
                semester, matric);
        if (students.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(Map.of("message", "Student not found in the active semester"));
        }
        Map<String, Object> current = students.get(0);
        if (current.get("check_in_at") != null && current.get("check_out_at") == null) {
            return ResponseEntity.status(HttpStatus.CONFLICT)
                    .body(Map.of("message", "Student is already checked in"));
        }
        String roomNo = String.valueOf(current.get("room_no"));
        List<Integer> capacities = jdbc.query(
                "SELECT capacity FROM rooms WHERE room_no = ? FOR UPDATE",
                (rs, row) -> rs.getInt("capacity"), roomNo);
        if (capacities.isEmpty()) {
            return ResponseEntity.status(HttpStatus.CONFLICT)
                    .body(Map.of("message", "Student is assigned to an unknown room"));
        }
        List<Integer> occupied = jdbc.queryForList(
                "SELECT matric FROM students WHERE semester = ? AND room_no = ? "
              + "AND check_in_at IS NOT NULL AND check_out_at IS NULL FOR UPDATE", Integer.class, semester, roomNo);
        if (occupied.size() >= capacities.get(0)) {
            return ResponseEntity.status(HttpStatus.CONFLICT)
                    .body(Map.of("message", "Room is at capacity"));
        }
        int n = jdbc.update(
            "UPDATE students SET check_in_at = NOW(), check_out_at = NULL "
          + "WHERE semester = ? AND matric = ? AND room_no = ? AND (check_in_at IS NULL OR check_out_at IS NOT NULL)",
                semester, matric, roomNo);
        if (n == 1) return ResponseEntity.ok(Map.of("message", "Student checked in"));
        return ResponseEntity.status(HttpStatus.CONFLICT)
                .body(Map.of("message", "Student could not be checked in"));
    }

    // ADMIN: check out.
    @Transactional
    @PostMapping("/checkout/{matric}")
    public ResponseEntity<?> checkOut(@PathVariable int matric,
            @RequestHeader(value = "X-Admin-Key", required = false) String key) {
        if (notAdmin(key)) return unauthorized();
        String semester = activeSemester();
        if (semester == null) return noActiveSemester();
        int n = jdbc.update(
            "UPDATE students SET check_out_at = NOW() "
          + "WHERE semester = ? AND matric = ? AND check_in_at IS NOT NULL AND check_out_at IS NULL", semester, matric);
        if (n == 1) return ResponseEntity.ok(Map.of("message", "Student checked out"));
        return ResponseEntity.status(HttpStatus.CONFLICT)
                .body(Map.of("message", "Student is not checked in or is already checked out"));
    }

    // ADMIN: delete student record from the active semester.
    @Transactional
    @DeleteMapping("/students/{matric}")
    public ResponseEntity<?> deleteStudent(@PathVariable int matric,
            @RequestHeader(value = "X-Admin-Key", required = false) String key) {
        if (notAdmin(key)) return unauthorized();
        String semester = activeSemester();
        if (semester == null) return noActiveSemester();
        int n = jdbc.update("DELETE FROM students WHERE semester = ? AND matric = ?", semester, matric);
        if (n == 0) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(Map.of("message", "Student not found in the active semester"));
        }
        return ResponseEntity.ok(Map.of("message", "Student deleted"));
    }

    public record NewStudent(Integer matric, String name, String roomNo, String remarks, boolean checkInNow) {}
    public record StudentUpdate(Integer matric, String name, String roomNo, String remarks) {}
}
