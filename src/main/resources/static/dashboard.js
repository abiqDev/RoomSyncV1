const roomGroups = document.querySelector("#room-groups");
const notice = document.querySelector("#notice");
const syncLabel = document.querySelector("#sync-label");
const updatedAt = document.querySelector("#updated-at");
const activeBlocks = ["A", "B", "C", "D"];
let selectedBlock = new URLSearchParams(location.search).get("block") || "";
let requestPending = false;
let hasData = false;
let roomOptionsPopulated = false;
let currentStudent = null;
let roomDetailsRequest = 0;
const studentUpdateForm = document.querySelector("#student-update");
const studentUpdateButton = document.querySelector("#student-update-action");
const studentUpdateMessage = document.querySelector("#student-update-message");
const studentUpdateDialog = document.querySelector("#student-update-dialog");
const studentUpdateFeedback = document.querySelector("#student-update-feedback");

if (!activeBlocks.includes(selectedBlock)) selectedBlock = "";
document.querySelectorAll("[data-block]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.block === selectedBlock)));

function statusFor(room) {
  if (room.checked_in >= room.capacity) return "full";
  if (room.checked_in > 0) return "partial";
  return "empty";
}

function iconFor(state) {
  return state === "full" ? "people" : state === "partial" ? "person" : "bed";
}

function escapeText(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function setStatusMessage(output, message, isError = false) {
  output.textContent = message;
  output.classList.toggle("is-error", isError);
  output.classList.remove("is-occupied");
  if (message === "Already Occupied") {
    void output.offsetWidth;
    output.classList.add("is-occupied");
  }
}

function setAdminMessage(message, isError = false) {
  setStatusMessage(document.querySelector("#admin-message"), message, isError);
}

async function adminRequest(url, options = {}) {
  const key = document.querySelector("#admin-key").value;
  if (!key) throw new Error("Enter the admin key first.");
  const response = await fetch(url, {
    ...options,
    cache: "no-store",
    headers: { ...options.headers, "X-Admin-Key": key },
  });
  const result = await response.json().catch(() => ({}));
  if (response.status === 405 && options.method === "PATCH") {
    throw new Error("This server does not support student updates. Restart RoomSync and refresh this page.");
  }
  if (!response.ok) throw new Error(result.message || "The request could not be completed.");
  return result;
}

function populateRoomOptions(rooms) {
  if (roomOptionsPopulated) return;
  const select = document.querySelector("#new-room");
  select.replaceChildren(new Option("Choose a room", ""));
  for (const room of rooms) select.add(new Option(`${room.room_no} / Block ${room.block} / Floor ${room.floor}`, room.room_no));
  roomOptionsPopulated = true;
}

function renderStudent(student) {
  if (studentUpdateDialog.open) studentUpdateDialog.close();
  setStatusMessage(studentUpdateMessage, "");
  currentStudent = student;
  document.querySelector("#student-name").textContent = student.name;
  document.querySelector("#student-matric").textContent = student.matric;
  document.querySelector("#student-room-value").textContent = student.room_no;
  document.querySelector("#student-checkin").textContent = student.check_in_at || "Not checked in";
  document.querySelector("#student-checkout").textContent = student.check_out_at || "Not checked out";
  document.querySelector("#student-remarks").textContent = student.remarks || "None";
  document.querySelector("#student-check-action").textContent = student.check_in_at && !student.check_out_at ? "Check out student" : "Check in student";
  document.querySelector("#student-result").hidden = false;
}

async function lookupStudent(matric) {
  try {
    const student = await adminRequest(`/api/students/${encodeURIComponent(matric)}`);
    renderStudent(student);
    setAdminMessage("Student record loaded.");
  } catch (error) {
    currentStudent = null;
    document.querySelector("#student-result").hidden = true;
    setAdminMessage(error.message, true);
  }
}

async function runStudentAction() {
  if (!currentStudent) return;
  const checkedIn = currentStudent.check_in_at && !currentStudent.check_out_at;
  const action = checkedIn ? "checkout" : "checkin";
  const button = document.querySelector("#student-check-action");
  button.disabled = true;
  try {
    const result = await adminRequest(`/api/${action}/${encodeURIComponent(currentStudent.matric)}`, { method: "POST" });
    setAdminMessage(result.message);
    await loadRooms();
    await lookupStudent(currentStudent.matric);
  } catch (error) {
    setAdminMessage(error.message, true);
  } finally {
    button.disabled = false;
  }
}

function updateSummary(rooms, allRooms) {
  const totals = { empty: 0, partial: 0, full: 0, occupiedBeds: 0, capacity: 0 };
  const blocks = new Map(activeBlocks.map((block) => [block, { occupied: 0, capacity: 0 }]));
  for (const room of rooms) {
    const state = statusFor(room);
    totals[state] += 1;
    totals.occupiedBeds += room.checked_in;
    totals.capacity += room.capacity;
  }
  for (const room of allRooms) {
    const block = blocks.get(room.block);
    if (block) {
      block.occupied += room.checked_in;
      block.capacity += room.capacity;
    }
  }
  const total = rooms.length;
  for (const state of ["empty", "partial", "full"]) {
    document.querySelector(`#${state}-count`).textContent = totals[state].toLocaleString();
    document.querySelector(`#${state}-share`).textContent = `${total ? (totals[state] * 100 / total).toFixed(1) : "0.0"}% of rooms`;
  }
  const campusCapacity = allRooms.reduce((sum, room) => sum + room.capacity, 0);
  const campusBeds = allRooms.reduce((sum, room) => sum + room.checked_in, 0);
  document.querySelector("#fleet-density").textContent = `${campusCapacity ? (campusBeds * 100 / campusCapacity).toFixed(1) : "0.0"}%`;
  document.querySelector("#vacant-count").textContent = totals.empty.toLocaleString();
  document.querySelector("#block-loads").innerHTML = activeBlocks.map((name) => {
    const block = blocks.get(name);
    const percent = block.capacity ? (block.occupied * 100 / block.capacity) : 0;
    return `<div class="block-load"><span>Block ${name}</span><div class="load-track" role="progressbar" aria-label="Block ${name} bed occupancy" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent.toFixed(1)}"><span style="width:${percent}%"></span></div><strong>${percent.toFixed(1)}%</strong></div>`;
  }).join("");
  document.querySelector("#room-count").textContent = `${total.toLocaleString()} rooms in this view`;
  document.querySelector("#capacity-note").textContent = rooms.some((room) => room.capacity !== 2) ? "Room capacity varies" : "Two-bed rooms";
}

function renderRooms(rooms) {
  const visible = selectedBlock ? rooms.filter((room) => room.block === selectedBlock) : rooms;
  if (!visible.length) {
    roomGroups.innerHTML = `<div class="empty-state"><strong>No rooms in this view</strong><p>Choose another block to see room availability.</p></div>`;
    return;
  }
  const floors = new Map();
  for (const room of visible) {
    const key = `${room.block}-${room.floor}`;
    if (!floors.has(key)) floors.set(key, []);
    floors.get(key).push(room);
  }
  roomGroups.innerHTML = [...floors.entries()].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })).map(([key, floorRooms]) => {
    const [block, floor] = key.split("-");
    const tiles = floorRooms.sort((a, b) => a.room_no.localeCompare(b.room_no, undefined, { numeric: true })).map((room) => {
      const state = statusFor(room);
      const label = state === "empty" ? "Empty" : state === "partial" ? "1 occupant" : "Full";
      const contents = `<div class="room-tile__head"><span class="room-code">${escapeText(room.room_no)}</span><span class="room-fraction">${room.checked_in}/${room.capacity}</span></div><div class="room-state"><svg class="icon" aria-hidden="true"><use href="#icon-${iconFor(state)}"/></svg><span>${label}, ${room.capacity} beds</span></div>`;
      if (room.checked_in > 0) {
        return `<button class="room-tile room-tile-button" type="button" data-state="${state}" data-room-no="${escapeText(room.room_no)}" aria-haspopup="dialog" aria-label="Room ${escapeText(room.room_no)}, ${label}, ${room.checked_in} of ${room.capacity} beds. View student details">${contents}</button>`;
      }
      return `<article class="room-tile" data-state="${state}" aria-label="Room ${escapeText(room.room_no)}, ${label}, ${room.checked_in} of ${room.capacity} beds">${contents}</article>`;
    }).join("");
    return `<section class="floor-group" aria-label="Block ${block}, floor ${floor}"><h3 class="floor-heading"><span>Block ${block} / Floor ${floor}</span><span>${floorRooms.length} rooms</span></h3><div class="room-grid">${tiles}</div></section>`;
  }).join("");
}

async function showRoomStudents(roomNo) {
  const requestId = ++roomDetailsRequest;
  const dialog = document.querySelector("#room-details-dialog");
  const status = document.querySelector("#room-details-status");
  const list = document.querySelector("#room-student-list");
  dialog.dataset.roomNo = roomNo;
  document.querySelector("#room-details-title").textContent = `Room ${roomNo} residents`;
  status.textContent = "Loading student details…";
  list.replaceChildren();
  dialog.showModal();
  document.querySelector("#close-room-details").focus();

  try {
    const students = await adminRequest(`/api/rooms/${encodeURIComponent(roomNo)}/students`);
    if (requestId !== roomDetailsRequest || !dialog.open) return;
    status.textContent = students.length ? `${students.length} student${students.length === 1 ? "" : "s"} currently checked in` : "No students are currently checked into this room.";
    for (const student of students) {
      const item = document.createElement("li");
      item.className = "room-resident";
      const info = document.createElement("div");
      info.className = "room-resident__info";
      const name = document.createElement("h3");
      name.textContent = student.name;
      const matric = document.createElement("p");
      matric.textContent = `Matric number: ${student.matric}`;
      const checkIn = document.createElement("p");
      checkIn.textContent = `Checked in: ${student.check_in_at || "Unknown"}`;
      info.append(name, matric, checkIn);
      if (student.remarks) {
        const remarks = document.createElement("p");
        remarks.textContent = `Remarks: ${student.remarks}`;
        info.append(remarks);
      }
      const actions = document.createElement("div");
      actions.className = "room-resident__actions";
      const runResidentAction = async (button, url, method) => {
        button.disabled = true;
        try {
          const result = await adminRequest(url, { method });
          setAdminMessage(result.message);
          await Promise.all([loadRooms(), showRoomStudents(roomNo)]);
        } catch (error) {
          status.textContent = error.message;
          button.disabled = false;
        }
      };

      const del = document.createElement("button");
      del.type = "button";
      del.className = "room-resident__action room-resident__delete";
      del.textContent = "Delete";
      del.setAttribute("aria-label", `Delete ${student.name}`);
      del.addEventListener("click", () => {
        // ponytail: native confirm avoids a second nested modal
        if (!window.confirm(`Delete ${student.name} (${student.matric}) from the database? This cannot be undone.`)) return;
        runResidentAction(del, `/api/students/${encodeURIComponent(student.matric)}`, "DELETE");
      });

      const checkOut = document.createElement("button");
      checkOut.type = "button";
      checkOut.className = "room-resident__action room-resident__checkout";
      checkOut.textContent = "Check out";
      checkOut.setAttribute("aria-label", `Check out ${student.name}`);
      checkOut.addEventListener("click", () => {
        runResidentAction(checkOut, `/api/checkout/${encodeURIComponent(student.matric)}`, "POST");
      });

      actions.append(del, checkOut);
      item.append(info, actions);
      list.append(item);
    }
  } catch (error) {
    if (requestId === roomDetailsRequest && dialog.open) status.textContent = error.message;
  }
}

function showError(message) {
  notice.innerHTML = `${escapeText(message)} <button type="button" id="retry">Try again</button>`;
  notice.hidden = false;
  document.querySelector("#retry").addEventListener("click", loadRooms, { once: true });
}

async function loadRooms() {
  if (requestPending) return;
  requestPending = true;
  const refresh = document.querySelector("#refresh");
  refresh.disabled = true;
  if (!hasData) roomGroups.setAttribute("aria-busy", "true");
  try {
    const [response, termResponse] = await Promise.all([fetch("/api/rooms", { cache: "no-store" }), fetch("/api/term", { cache: "no-store" })]);
    if (!response.ok || !termResponse.ok) throw new Error("Room data could not be loaded.");
    const [data, term] = await Promise.all([response.json(), termResponse.json()]);
    const rooms = data.map((room) => ({ ...room, capacity: Number(room.capacity), checked_in: Number(room.checked_in), floor: Number(room.floor) }));
    if (rooms.some((room) => !room.room_no || !activeBlocks.includes(room.block) || !Number.isFinite(room.floor) || !Number.isFinite(room.capacity) || room.capacity < 1 || !Number.isFinite(room.checked_in) || room.checked_in < 0)) throw new Error("The room data has an invalid record.");
    const visible = selectedBlock ? rooms.filter((room) => room.block === selectedBlock) : rooms;
    updateSummary(visible, rooms);
    renderRooms(rooms);
    populateRoomOptions(rooms);
    document.querySelector("#term-label").textContent = `Semester ${term.code}`;
    notice.hidden = true;
    syncLabel.textContent = "Live Sync Active";
    updatedAt.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
    hasData = true;
  } catch (error) {
    syncLabel.textContent = hasData ? "Connection interrupted" : "Room data unavailable";
    showError(error instanceof TypeError ? "Could not reach the room service." : error.message || "Room data could not be loaded.");
    if (!hasData) roomGroups.innerHTML = `<div class="empty-state"><strong>Room data is unavailable</strong><p>Reconnect to the room service, then try again.</p></div>`;
  } finally {
    requestPending = false;
    refresh.disabled = false;
    roomGroups.setAttribute("aria-busy", "false");
  }
}

function setBlock(block) {
  selectedBlock = block;
  const url = new URL(location.href);
  if (block) url.searchParams.set("block", block);
  else url.searchParams.delete("block");
  history.pushState({}, "", url);
  document.querySelectorAll("[data-block]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.block === block)));
  loadRooms();
}

document.querySelectorAll("[data-block]").forEach((button) => button.addEventListener("click", () => setBlock(button.dataset.block)));
document.querySelector("#refresh").addEventListener("click", loadRooms);
roomGroups.addEventListener("click", (event) => {
  const room = event.target.closest(".room-tile-button");
  if (room) showRoomStudents(room.dataset.roomNo);
});
document.querySelector("#close-room-details").addEventListener("click", () => document.querySelector("#room-details-dialog").close());
document.querySelector("#room-details-dialog").addEventListener("close", (event) => {
  roomDetailsRequest += 1;
  document.querySelector("#room-student-list").replaceChildren();
  document.querySelector("#room-details-status").textContent = "";
  const roomNo = event.currentTarget.dataset.roomNo;
  [...roomGroups.querySelectorAll(".room-tile-button")].find((room) => room.dataset.roomNo === roomNo)?.focus();
});
document.querySelector("#toggle-admin-key").addEventListener("click", (event) => {
  const input = document.querySelector("#admin-key");
  const button = event.currentTarget;
  const visible = input.type === "password";
  input.type = visible ? "text" : "password";
  button.setAttribute("aria-label", `${visible ? "Hide" : "Show"} admin key`);
  button.setAttribute("aria-pressed", String(visible));
  button.querySelector("use").setAttribute("href", visible ? "#icon-eye-off" : "#icon-eye");
});
document.querySelector("#student-search").addEventListener("submit", (event) => {
  event.preventDefault();
  lookupStudent(document.querySelector("#search-matric").value);
});
document.querySelector("#student-check-action").addEventListener("click", runStudentAction);
studentUpdateButton.addEventListener("click", () => {
  if (!currentStudent) return;
  const name = document.querySelector("#edit-student-name");
  name.value = currentStudent.name;
  document.querySelector("#edit-student-matric").value = currentStudent.matric;
  document.querySelector("#edit-student-room").value = currentStudent.room_no;
  document.querySelector("#edit-student-remarks").value = currentStudent.remarks ?? "";
  setStatusMessage(studentUpdateMessage, "");
  setStatusMessage(studentUpdateFeedback, "");
  studentUpdateDialog.showModal();
  name.focus();
});
document.querySelector("#student-update-cancel").addEventListener("click", () => {
  studentUpdateDialog.close();
});
studentUpdateDialog.addEventListener("cancel", (event) => {
  if (studentUpdateForm.querySelector('[type="submit"]').disabled) event.preventDefault();
});
studentUpdateForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const student = currentStudent;
  const save = studentUpdateForm.querySelector('[type="submit"]');
  const cancel = document.querySelector("#student-update-cancel");
  if (!student || save.disabled) return;
  const name = document.querySelector("#edit-student-name").value.trim();
  const matric = document.querySelector("#edit-student-matric").valueAsNumber;
  const roomNo = document.querySelector("#edit-student-room").value.trim();
  const remarks = document.querySelector("#edit-student-remarks").value.trim();
  if (!name || !roomNo) {
    setStatusMessage(studentUpdateFeedback, "Enter a student name and room.", true);
    document.querySelector(name ? "#edit-student-room" : "#edit-student-name").focus();
    return;
  }
  save.disabled = cancel.disabled = studentUpdateButton.disabled = true;
  setStatusMessage(studentUpdateFeedback, "Saving changes…");
  try {
    const updated = await adminRequest(`/api/students/${encodeURIComponent(student.matric)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, matric, roomNo, remarks }),
    });
    if (currentStudent === student) {
      renderStudent(updated);
      document.querySelector("#search-matric").value = updated.matric;
      setStatusMessage(studentUpdateMessage, "Student information updated successfully.");
      studentUpdateButton.disabled = false;
      studentUpdateButton.focus();
    }
    loadRooms();
  } catch (error) {
    if (currentStudent === student) setStatusMessage(studentUpdateFeedback, error.message, true);
  } finally {
    save.disabled = cancel.disabled = studentUpdateButton.disabled = false;
  }
});
document.querySelector("#student-create").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button[type=submit]");
  const matric = document.querySelector("#new-matric").value;
  const values = new FormData(form);
  button.disabled = true;
  setStatusMessage(document.querySelector("#student-create-message"), "Adding student…");
  try {
    const result = await adminRequest("/api/students", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        matric: Number(matric),
        name: values.get("name"),
        roomNo: values.get("roomNo"),
        remarks: values.get("remarks") || null,
        checkInNow: values.has("checkInNow"),
      }),
    });
    form.reset();
    setStatusMessage(document.querySelector("#student-create-message"), result.message);
    setAdminMessage(result.message);
    await loadRooms();
    await lookupStudent(matric);
  } catch (error) {
    setStatusMessage(document.querySelector("#student-create-message"), error.message, true);
  } finally {
    button.disabled = false;
  }
});
window.addEventListener("popstate", () => {
  selectedBlock = new URLSearchParams(location.search).get("block") || "";
  document.querySelectorAll("[data-block]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.block === selectedBlock)));
  loadRooms();
});

loadRooms();
window.setInterval(loadRooms, 10_000);
