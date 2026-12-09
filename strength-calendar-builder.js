/* Calendar-first setup for unstarted Strength mesocycles. Workout and progression engines stay shared. */
(() => {
  "use strict";
  const weekdays = [1, 2, 3, 4, 5, 6, 0];
  const defaultTemplate = "balanced-hypertrophy-4-day";
  const options = [
    ["upper", "Upper / Lower · 4 lifts"], ["full", "Full Body · 3 lifts"],
    ["ppl", "Push / Pull / Legs · 3 lifts"], ["blank", "Blank calendar"]
  ];
  const sampleSplits = {
    full: [
      ["Full Body — Squat", ["back-squat", "incline-dumbbell-press", "seated-cable-row"]],
      ["Full Body — Hinge", ["romanian-deadlift", "selectorized-chest-press", "neutral-grip-lat-pulldown"]],
      ["Full Body — Mixed", ["leg-press", "seated-dumbbell-shoulder-press", "dumbbell-curl"]]
    ],
    ppl: [
      ["Chest, Shoulders, and Triceps", ["barbell-bench-press", "machine-shoulder-press", "rope-pushdown"]],
      ["Back and Biceps", ["wide-grip-lat-pulldown", "seated-cable-row", "dumbbell-curl"]],
      ["Quads and Hamstrings", ["back-squat", "romanian-deadlift", "leg-extension"]]
    ]
  };
  const $ = selector => document.querySelector(selector);
  const dialog = () => $("#mesocycleDialog");
  const body = () => $("#mesocycleBuilderBody");
  const esc = escapeHtml;
  const copy = structuredClone;
  const weekProgress = () => ({ week:1, slot:0, completed:[], skipped:[], rescheduled:[], needsWeekReview:false });
  const modeFields = ["schedule", "cycleLength", "trainingWeeks", "normalCycles", "deloadMode", "includeDeload", "totalWeeks", "totalCycles", "totalDays", "daysPerWeek", "progress"];
  let model = null, draftEdited = false, reviewing = false, validating = false, message = "";
  let recovery = null;
  let renderFocus = "";
  const owns = candidate => Boolean(model && candidate === model);
  const rolling = () => isRollingMeso(model);
  const labels = position => rolling() ? "Cycle Day " + (position + 1) : mesoWeekdays[position];
  const training = slot => Boolean(slot?.workout && slot.dayType !== "rest");
  const option = (value, label, current) => '<option value="' + esc(String(value)) + '"' + (String(value) === String(current) ? " selected" : "") + ">" + esc(String(label)) + "</option>";
  const span = (min, max) => Array.from({ length:max - min + 1 }, (_, i) => i + min);
  const selectNumber = (id, min, max, value) => '<select id="' + id + '">' + span(min,max).map(n => option(n,n,value)).join("") + '</select>';
  const names = () => rolling() ? span(0, model.cycleLength - 1) : weekdays;
  const positionOf = (slot,index) => rolling() ? index : Number(slot.dayIndex);
  const slotAt = position => rolling() ? model.schedule[position] : model.schedule.find(slot => Number(slot.dayIndex) === position);
  const selected = () => recovery.selected;
  const edited = () => { draftEdited = true; };
  const positionUI = (position, edit = false) => { recovery.selected = position; recovery.editing = edit; };

  function canUse(source) {
    if (!source) return true;
    const progress = source.progress || {};
    const days = (source.schedule || []).map(slot => Number(slot.dayIndex));
    const validDays = isRollingMeso(source) || (days.every(day => weekdays.includes(day)) && new Set(days).size === days.length);
    return validDays && !["active","completed"].includes(source.status) && data.mesocycles.active?.id !== source.id &&
      !["completed","skipped","restCompleted","rescheduled","occurrenceOverrides","extraRestDays"].some(key => progress[key]?.length) &&
      Number(progress.week || 1) < 2 && Number(progress.cycle || 1) < 2 && !progress.slot && !progress.day &&
      !data.history.some(entry => entry.mesocycle?.mesocycleId === source.id);
  }

  function targetMetadata(workout) {
    for (const exercise of workout.exercises || []) {
      if (exercise.targetMuscle != null || exercise.primaryMuscle) continue;
      const muscle = rollingCanonicalTargetMuscle(exercise, definitionForExercise(exercise));
      if (muscle) exercise.targetMuscle = muscle;
    }
  }

  function makeSlot(position, isTraining, workout) {
    const entry = {
      id:crypto.randomUUID(), order:0,
      workout:workout || { id:crypto.randomUUID(), name:isTraining ? labels(position) + " Workout" : "Rest Day", notes:"", exercises:[] }
    };
    return rolling()
      ? { ...entry, cycleDay:position + 1, dayType:isTraining ? "training" : "rest", restTitle:"Rest Day", notes:"" }
      : { ...entry, dayIndex:position };
  }

  function rebuildTotals() {
    if (rolling()) {
      model.schedule.forEach((slot,index) => { slot.order = index; slot.cycleDay = index + 1; });
      model.totalCycles = rollingTotalCycles(model);
      model.totalDays = model.cycleLength * model.totalCycles;
      model.totalWeeks = Math.ceil(model.totalDays / 7);
      model.includeDeload = model.deloadMode === "final-cycle";
    } else {
      model.schedule.forEach((slot,index) => { slot.order = index; });
      model.totalWeeks = model.trainingWeeks + (model.includeDeload ? 1 : 0);
    }
    model.daysPerWeek = model.schedule.filter(training).length;
  }

  function applySplit(split) {
    const template = split === "upper" ? PREMADE_PROGRAM_TEMPLATES.find(item => item.id === defaultTemplate) :
      PREMADE_PROGRAM_TEMPLATES.find(item => item.id === split);
    const base = template ? mesocycleFromProgramTemplate(template).schedule : (sampleSplits[split] || []).map(([name,ids],index) => ({
      dayIndex:[1,3,5][index],
      workout:{id:crypto.randomUUID(), name, notes:"", exercises:ids.map(exerciseId => templateExercisePrescription({exerciseId})).filter(Boolean)}
    }));
    if (rolling() && base.length > model.cycleLength) {
      message = "Choose at least " + base.length + " cycle days for this split.";
      return false;
    }
    if (!rolling()) model.schedule = base.map(({dayIndex,workout}) => makeSlot(dayIndex,true,workout));
    else {
      const positions = base.map(({dayIndex}) => weekdays.indexOf(Number(dayIndex)));
      const fits = positions.every(position => position < model.cycleLength);
      model.schedule = names().map(position => {
        const use = fits ? positions.indexOf(position) : position;
        return makeSlot(position, Boolean(base[use]), base[use]?.workout);
      });
    }
    recovery.restWorkouts = {};
    recovery.split = split;
    positionUI(firstTrainingDay());
    rebuildTotals();
    return true;
  }

  function firstTrainingDay() {
    return names().find(position => training(slotAt(position))) ?? names()[0];
  }

  function prepare(source) {
    if (!canUse(source)) { model = null; return false; }
    model = mesoBuilder = source ? copy(source) : newMesocycle();
    model.scheduleType ||= "weekly";
    model.startDate ||= FleemanSchedule.dateKey(new Date());
    model.trainingWeeks ||= 4;
    model.normalCycles ||= 4;
    model.cycleLength ||= 8;
    model.deloadMode ||= "none";
    model.progress ||= weekProgress();
    if (rolling()) normalizeRollingMesocycle(model);
    recovery = model.calendarDraft ||= {};
    recovery.restWorkouts ||= {};
    recovery.split ||= source?.sourceTemplateId || "upper";
    if (!source) { applySplit("upper"); model.includeDeload = true; rebuildTotals(); }
    model.schedule.forEach(slot => { if (training(slot)) targetMetadata(slot.workout); });
    if (!names().includes(recovery.selected)) positionUI(firstTrainingDay());
    draftEdited = Boolean(source);
    reviewing = Boolean(source?.calendarDraft && source.builderStep === 5);
    validating = false; message = ""; renderFocus = "";
    $("#mesocycleDialogTitle").textContent = source ? "Edit strength program" : "Build a strength program";
    FormValidation.clearAll(dialog());
    FormValidation.bindLiveClear(dialog(), { isCorrected:isMesoFieldCorrected });
    return true;
  }

  function switchMode(next) {
    if (next === model.scheduleType) return;
    const previous = model.scheduleType;
    const previousPosition = recovery.selected;
    const before = model.schedule;
    const keep = Object.fromEntries(modeFields.map(field => [field,model[field]]));
    const alternate = recovery.alternate;
    recovery.alternate = { mode:previous, layout:copy(keep), selected:previousPosition, split:recovery.split, restWorkouts:recovery.restWorkouts };
    model.scheduleType = next;
    if (alternate?.mode === next) {
      for (const field of modeFields) model[field] = alternate.layout[field];
      recovery.restWorkouts = alternate.restWorkouts || {};
      recovery.split = alternate.split;
      positionUI(names().includes(alternate.selected) ? alternate.selected : firstTrainingDay());
    } else {
      recovery.restWorkouts = {};
      if (rolling()) {
        model.cycleLength = Math.max(7, model.cycleLength || 8);
        model.normalCycles = model.trainingWeeks;
        model.deloadMode = model.includeDeload ? "final-cycle" : "none";
        model.schedule = names().map(index => {
          const workout = before.find(slot => Number(slot.dayIndex) === weekdays[index])?.workout;
          return makeSlot(index,Boolean(workout),workout && copy(workout));
        });
        model.progress = rollingProgressDefaults();
      } else {
        model.trainingWeeks = Math.min(12, Math.max(2, model.normalCycles));
        model.includeDeload = model.deloadMode === "final-cycle";
        model.schedule = before.slice(0,7).flatMap((slot,index) => training(slot) ? [makeSlot(weekdays[index],true,copy(slot.workout))] : []);
        model.progress = weekProgress();
        if (before.slice(7).some(training)) message = "Only the first seven cycle days were copied. The full sequence is still in Rolling Cycle.";
      }
      positionUI(firstTrainingDay());
    }
    rebuildTotals();
    edited();
  }

  function resizeCycle(length) {
    const tail = model.schedule.slice(length);
    if (tail.some(training)) {
      $("#strengthCycleLength").value = model.cycleLength;
      showMessage("Move workouts out of the days you want to remove, or make those days rest days first.");
      return;
    }
    if (tail.some(slot => slot.trainingWorkout?.exercises?.length || slot.notes || (slot.restTitle && slot.restTitle !== "Rest Day")) &&
      !confirm("Shorten the cycle and remove saved notes or previous workout choices on the last days?")) {
      $("#strengthCycleLength").value = model.cycleLength;
      return;
    }
    model.cycleLength = length;
    model.schedule.length = Math.min(length,model.schedule.length);
    while (model.schedule.length < length) model.schedule.push(makeSlot(model.schedule.length,false));
    if (selected() >= length) positionUI(firstTrainingDay());
    rebuildTotals();
    edited();
    rerender("#strengthCycleLength");
  }

  function changeDay(position, isTraining) {
    if (rolling()) {
      const slot = slotAt(position);
      if (isTraining && !slot.trainingWorkout && !slot.workout?.exercises?.length) slot.workout = makeSlot(position,true).workout;
      setRollingDayType(slot, isTraining ? "training" : "rest");
    } else if (isTraining) {
      model.schedule.push(recovery.restWorkouts[position] || makeSlot(position,true));
      delete recovery.restWorkouts[position];
    } else {
      recovery.restWorkouts[position] = slotAt(position);
      model.schedule = model.schedule.filter(slot => Number(slot.dayIndex) !== position);
    }
    positionUI(position,isTraining);
    rebuildTotals();
    edited();
  }

  function moveDay(from,to) {
    if (from === to || !names().includes(to) || !training(slotAt(from))) return false;
    const swapping = training(slotAt(to));
    if (rolling()) [model.schedule[from],model.schedule[to]] = [model.schedule[to],model.schedule[from]];
    else {
      const moving = slotAt(from), destination = slotAt(to);
      moving.dayIndex = to;
      if (destination) destination.dayIndex = from;
    }
    positionUI(to);
    rebuildTotals();
    edited();
    message = swapping ? "Workouts swapped between " + labels(from) + " and " + labels(to) + "." : "Workout moved to " + labels(to) + ".";
    return true;
  }

  function resultFor(mesocycle) {
    const snapshot = copy(mesocycle);
    const result = FormValidation.merge(...[1,2,3,4].map(step => validateMesoStep(step,snapshot)));
    if (isRollingMeso(mesocycle)) FormValidation.collection(result, "calendar.days", mesocycle.schedule.filter(training), { message:"Add at least one training day to this rolling cycle." });
    else mesocycle.schedule.forEach((slot,index) => {
      FormValidation.required(result, "schedule." + index + ".workoutName", slot.workout.name, "Enter a workout name for " + mesoWeekdays[slot.dayIndex] + ".");
    });
    return result;
  }

  const boardTitle = () => rolling() ? "Rolling calendar" : "Training week";
  const blockLength = () => rolling() ? model.normalCycles + " cycles" : model.trainingWeeks + " weeks";
  const blockText = () => blockLength() + (model.includeDeload ? " + deload" : "");
  const shortLabel = position => rolling() ? "Day " + (position + 1) : mesoWeekdays[position].slice(0,3);
  const countLabel = () => model.daysPerWeek + (model.daysPerWeek === 1 ? " lift" : " lifts") + " · " + (names().length - model.daysPerWeek) + " rest";
  const workoutTitle = slot => training(slot) ? (slot.workout.name || "Unnamed workout") : (slot?.restTitle || "Rest Day");
  function updateDayTitle(position, slot) {
    const title = workoutTitle(slot);
    $('[data-strength-day="' + position + '"] strong').textContent = title;
    $("#strengthDayTitle").textContent = title;
  }
  const scheduleIndex = position => model.schedule.indexOf(slotAt(position));
  const saveDraft = () => { edited(); saveMesocycleDraft(); };
  function rerender(focus = "") { renderFocus = focus; renderMesoBuilder(); }
  function showMessage(value) { message = value; $("#strengthCalendarMessage").textContent = value; }

  function enableDayDrag(grid) {
    let gesture = null, highlighted = null, suppressClick = false;
    const tileAt = (x,y) => {
      const tile = document.elementFromPoint(x,y)?.closest("[data-strength-day]");
      return tile && tile !== gesture?.origin && grid.contains(tile) ? tile : null;
    };
    const hint = () => $("#strengthCalendarDragTarget");
    const highlight = tile => {
      if (highlighted === tile) return;
      if (highlighted) delete highlighted.dataset.strengthDrop;
      highlighted = tile;
      if (tile) {
        const swapping = tile.dataset.kind === "lift";
        tile.dataset.strengthDrop = swapping ? "swap" : "move";
        hint().textContent = swapping ? "Release to swap with " + labels(Number(tile.dataset.strengthDay)) + "." : "Release to move to " + labels(Number(tile.dataset.strengthDay)) + ".";
      } else hint().textContent = "";
    };
    const clearVisuals = () => {
      gesture?.origin.classList.remove("is-strength-dragging");
      highlight(null);
    };
    const cancel = event => {
      if (event.pointerId !== gesture?.id) return;
      clearVisuals();
      gesture = null;
    };
    grid.addEventListener("pointerdown", event => {
      const origin = event.target.closest("[data-strength-movable]");
      if (!origin || gesture || !event.isPrimary || event.button !== 0 ||
        (event.pointerType !== "mouse" && !event.target.closest(".strength-drag-grip"))) return;
      gesture = { origin, id:event.pointerId, x:event.clientX, y:event.clientY, active:false, cancelled:false };
      origin.setPointerCapture(event.pointerId);
    });
    grid.addEventListener("pointermove", event => {
      if (event.pointerId !== gesture?.id || gesture.cancelled) return;
      if (!gesture.active) {
        if (Math.hypot(event.clientX - gesture.x,event.clientY - gesture.y) < 7) return;
        gesture.active = true;
        gesture.origin.classList.add("is-strength-dragging");
        gesture.origin.focus({preventScroll:true});
      }
      highlight(tileAt(event.clientX,event.clientY));
    });
    grid.addEventListener("pointerup", event => {
      if (event.pointerId !== gesture?.id) return;
      const { origin, active, cancelled } = gesture;
      const target = active && !cancelled ? tileAt(event.clientX,event.clientY) : null;
      clearVisuals();
      gesture = null;
      if (!active) return;
      suppressClick = true;
      setTimeout(() => { suppressClick = false; },0);
      if (target && moveDay(Number(origin.dataset.strengthDay),Number(target.dataset.strengthDay))) {
        rerender('[data-strength-day="' + target.dataset.strengthDay + '"]');
        // Pointer drops do not use the ordinary button-click autosave path.
        persistMesoDraft({force:true});
      }
    });
    grid.addEventListener("pointercancel",cancel);
    grid.addEventListener("lostpointercapture",cancel);
    grid.addEventListener("keydown", event => {
      if (event.key !== "Escape" || !gesture?.active || gesture.cancelled) return;
      event.preventDefault();
      gesture.cancelled = true;
      clearVisuals();
    });
    grid.addEventListener("click", event => {
      if (!suppressClick) return;
      event.preventDefault();
      event.stopPropagation();
      suppressClick = false;
    },true);
  }

  function calendarTiles(result) {
    const invalidDays = result ? new Set(result.summary.map(item => /^schedule\.(\d+)\./.exec(item.field)?.[1]).filter(index => index != null).map(Number)) : new Set();
    const grid = document.createElement("div");
    grid.className = "strength-calendar-grid";
    grid.classList.toggle("is-rolling",rolling());
    grid.setAttribute("role","group");
    grid.setAttribute("aria-label",boardTitle());
    names().forEach(position => {
      const slot = slotAt(position), isTraining = training(slot), invalid = invalidDays.has(scheduleIndex(position));
      const tile = document.createElement("button");
      tile.type = "button";
      tile.dataset.strengthDay = String(position);
      tile.className = "strength-calendar-tile";
      tile.dataset.kind = isTraining ? "lift" : "rest";
      tile.setAttribute("aria-pressed",String(position === selected()));
      if (invalid) tile.setAttribute("aria-invalid","true");
      tile.innerHTML = '<span class="eyebrow">' + shortLabel(position) + " · " + (isTraining ? "Lift" : "Rest") + '</span><strong>'
        + esc(workoutTitle(slot)) + '</strong>' + (invalid ? '<small class="form-error">Check workout</small>' : isTraining ?
          '<small>' + slot.workout.exercises.length + (slot.workout.exercises.length === 1 ? " exercise" : " exercises") + '</small>' : '');
      if (!reviewing && isTraining) {
        tile.dataset.strengthMovable = "";
        tile.insertAdjacentHTML("beforeend",'<span class="strength-drag-grip" aria-hidden="true">⠿</span>');
      }
      tile.onclick = () => { reviewing = false; positionUI(position); rerender('[data-strength-day="' + position + '"]'); };
      grid.appendChild(tile);
    });
    if (!reviewing) {
      grid.setAttribute("aria-describedby","strengthCalendarDragHelp");
      enableDayDrag(grid);
    }
    return grid;
  }

  function dayEditor(result) {
    const position = selected(), slot = slotAt(position), isTraining = training(slot);
    const shell = document.createElement("section");
    shell.className = "strength-calendar-day-panel";
    shell.setAttribute("aria-labelledby","strengthDayTitle");
    const index = scheduleIndex(position);
    const errorsHere = result?.summary.some(item => item.field.startsWith("schedule." + index + "."));
    shell.innerHTML = '<div class="strength-calendar-heading"><div><p class="eyebrow">' + labels(position) +
      '</p><h3 id="strengthDayTitle">' + esc(workoutTitle(slot)) + '</h3></div>' + (!isTraining ?
      '<button type="button" id="strengthAddDay" class="primary-button compact">Add training day</button>' :
      '<button type="button" id="strengthEditDay" class="secondary-button compact" aria-expanded="' + Boolean(recovery.editing || errorsHere) + '">Edit workout</button>') + '</div>';
    if (!isTraining) {
      if (rolling()) {
        shell.insertAdjacentHTML("beforeend",'<div class="form-grid"><label>Rest-day title<input id="strengthRestTitle" value="' + esc(slot.restTitle || "") + '"></label><label>Rest-day notes<input id="strengthRestNotes" value="' + esc(slot.notes || "") + '"></label></div>');
        shell.querySelector("#strengthRestTitle").oninput = event => { slot.restTitle = event.target.value; updateDayTitle(position,slot); edited(); };
        shell.querySelector("#strengthRestNotes").oninput = event => { slot.notes = event.target.value; edited(); };
      }
      shell.querySelector("#strengthAddDay").onclick = () => { changeDay(position,true); rerender(".strength-workout-name"); };
      return shell;
    }
    const all = document.createElement("div");
    all.id = "mesoWorkoutDays";
    const card = document.createElement("div");
    card.className = "meso-workout-card strength-calendar-workout";
    card.dataset.scheduleIndex = String(index);
    const open = Boolean(recovery.editing || errorsHere);
    const actionTray = '<div class="exercise-actions"><button type="button" class="secondary-button compact preview-meso-day">Preview workout</button>' +
      (open ? '<button type="button" class="secondary-button compact browse-meso-library">Browse Exercise Library</button><button type="button" class="secondary-button compact add-meso-exercise">Create Custom Exercise</button>' : '') + '</div>';
    const list = slot.workout.exercises.filter(item => item.name).map(item =>
      '<li><span>' + esc(item.name) + '</span><small>' + Number(item.sets) + ' × ' + Number(item.minReps) + '–' + Number(item.maxReps) + '</small></li>').join("");
    card.innerHTML = (open ? '<div class="form-grid"><label>Workout name<input class="strength-workout-name" value="' +
      esc(slot.workout.name) + '" required></label><label>Workout notes<input class="day-notes" value="' + esc(slot.workout.notes || "") +
      '"></label></div>' + actionTray + '<div class="meso-exercises"></div>' :
      (list ? '<ul class="strength-workout-summary">' + list + '</ul>' : '<p class="small-note">No exercises yet.</p>') + actionTray) +
      '<div class="strength-calendar-move"><label>Move or swap with<select id="strengthMoveTo"><option value="">Choose a day</option>' +
      names().filter(day => day !== position).map(day => option(day,labels(day))).join("") +
      '</select></label><button type="button" id="strengthMoveDay" class="secondary-button compact">Move workout</button><button type="button" id="strengthMakeRest" class="secondary-button compact">Make rest day</button></div>';
    const editor = card.querySelector(".meso-exercises");
    if (editor) {
      slot.workout.exercises.forEach((exercise,exerciseIndex) => {
        const exerciseCard = mesoExerciseEditor(exercise,slot,exerciseIndex);
        exerciseCard.querySelectorAll('input[type="number"][data-field]').forEach(field => {
          if (exercise[field.dataset.field] === "") field.value = "";
          field.addEventListener("input", () => { if (field.value === "") exercise[field.dataset.field] = ""; });
        });
        editor.appendChild(exerciseCard);
      });
      const name = card.querySelector(".strength-workout-name");
      name.oninput = event => { slot.workout.name = event.target.value; updateDayTitle(position,slot); edited(); };
      card.querySelector(".day-notes").oninput = event => { slot.workout.notes = event.target.value; edited(); };
      card.querySelector(".browse-meso-library").onclick = event => openExerciseLibrary({type:"mesocycle",slot,trigger:event.currentTarget});
      assignMesoWorkoutKeys(card,index,name);
    }
    card.querySelector(".preview-meso-day").onclick = event => openWorkoutPreview(slot.workout,{trigger:event.currentTarget,startAction:null});
    card.querySelector("#strengthMoveDay").onclick = () => {
      const dest = card.querySelector("#strengthMoveTo").value;
      if (dest === "") { showMessage("Choose a destination before moving the workout."); card.querySelector("#strengthMoveTo").focus(); return; }
      moveDay(position,Number(dest)); rerender('[data-strength-day="' + dest + '"]');
    };
    card.querySelector("#strengthMakeRest").onclick = () => { changeDay(position,false); rerender("#strengthAddDay"); };
    shell.querySelector("#strengthEditDay").onclick = () => {
      if (validating && open) validating = false;
      recovery.editing = !open;
      rerender(recovery.editing ? ".strength-workout-name" : "#strengthEditDay");
    };
    all.appendChild(card);
    shell.appendChild(all);
    return shell;
  }

  function renderSetup(result) {
    const templateChoices = PREMADE_PROGRAM_TEMPLATES.filter(item => item.id !== defaultTemplate).map(item => [item.id,item.name]);
    const splitChoices = [...options,...templateChoices];
    body().innerHTML = '<div class="strength-calendar-setup"><fieldset><legend>Schedule</legend><div class="strength-calendar-type">' +
      [["weekly","Weekly Schedule"],["rolling","Rolling Cycle"]].map(([key,label]) =>
        '<button type="button" class="secondary-button compact" data-strength-mode="' + key + '" data-schedule-type="' + key + '" aria-pressed="' + (model.scheduleType === key) + '">' + label + '</button>').join("") +
      '</div></fieldset>' + (rolling() ? '<label>Cycle length' + selectNumber("strengthCycleLength",2,21,model.cycleLength) + '</label>' : '') +
      '<div class="strength-calendar-preset"><label>Starting split<select id="strengthStartingSplit">' +
      splitChoices.map(([key,label]) => option(key,label,recovery.split === defaultTemplate ? "upper" : recovery.split)).join("") +
      '</select></label><button type="button" id="strengthFillCalendar" class="secondary-button compact">Fill calendar</button></div></div>' +
      '<section class="strength-calendar-board"><div class="strength-calendar-heading"><h3>' + boardTitle() +
      '</h3><p class="small-note" id="strengthCalendarCounts">' + countLabel() + '</p></div><p class="small-note strength-drag-help" id="strengthCalendarDragHelp">' +
      '<span class="strength-drag-mouse-help">Drag a lift day to move or swap its workout.</span><span class="strength-drag-touch-help">Drag the grip on a lift day to move or swap its workout.</span></p>' +
      '<div id="strengthCalendarDays"></div><p id="strengthCalendarDragTarget" class="small-note"></p></section>';
    const board = $(".strength-calendar-board");
    FormValidation.setKey($("#strengthCalendarDays"),rolling() ? "calendar.days" : "mesocycle.daysPerWeek");
    $("#strengthCalendarDays").appendChild(calendarTiles(result));
    board.appendChild(dayEditor(result));

    const fields = document.createElement("details");
    fields.className = "strength-calendar-settings";
    fields.open = Boolean(recovery.settingsOpen || result?.summary.some(item => item.field.startsWith("mesocycle.") && item.field !== "mesocycle.daysPerWeek"));
    fields.innerHTML = '<summary>Block settings <span id="strengthBlockSummary" class="small-note">' + esc(blockText()) + '</span></summary>' +
      '<div class="form-grid"><label>Mesocycle name<input id="mesoName" required placeholder="Summer Hypertrophy Block" value="' + esc(model.name || "") + '"></label>' +
      '<label>Start date<input id="mesoStartDate" type="date" required value="' + esc(model.startDate) + '"></label>' +
      (rolling() ? '<label>Normal cycles' + selectNumber("rollingNormalCycles",1,20,model.normalCycles) + '</label>' :
        '<label>Training weeks' + selectNumber("mesoWeeks",2,12,model.trainingWeeks) + '</label>') +
      '<label>Add a deload<select id="mesoDeload">' + option("no","No",model.includeDeload ? "yes" : "no") +
      option("yes",rolling() ? "Yes — final cycle" : "Yes — final week",model.includeDeload ? "yes" : "no") + '</select></label>' +
      (rolling() ? '<label>Block notes<textarea id="rollingMesoNotes">' + esc(model.notes || "") + '</textarea></label>' : '') +
      '</div><div class="exercise-actions"><button type="button" class="secondary-button compact" data-strength-date="today">Start today</button>' +
      '<button type="button" class="secondary-button compact" data-strength-date="monday">Start next Monday</button></div>';
    fields.ontoggle = () => recovery.settingsOpen = fields.open;
    body().appendChild(fields);
    const status = document.createElement("p");
    status.id = "strengthCalendarMessage"; status.className = "small-note"; status.setAttribute("role","status"); status.textContent = message;
    body().appendChild(status);

    for (const [selector,key] of [["#mesoName","name"],["#mesoStartDate","startDate"],["#mesoWeeks","trainingWeeks"],["#rollingNormalCycles","normalCycles"],["#strengthCycleLength","cycleLength"]]) {
      FormValidation.setKey($(selector),"mesocycle." + key);
    }
    $("#mesoName").oninput = event => { model.name = event.target.value; edited(); };
    $("#mesoStartDate").oninput = event => { model.startDate = event.target.value; edited(); };
    $("#mesoDeload").onchange = event => {
      model.includeDeload = event.target.value === "yes";
      if (rolling()) model.deloadMode = model.includeDeload ? "final-cycle" : "none";
      updateBlock();
    };
    if (rolling()) {
      $("#rollingNormalCycles").onchange = event => { model.normalCycles = Number(event.target.value); updateBlock(); };
      $("#strengthCycleLength").onchange = event => resizeCycle(Number(event.target.value));
      $("#rollingMesoNotes").oninput = event => { model.notes = event.target.value; edited(); };
    } else $("#mesoWeeks").onchange = event => { model.trainingWeeks = Number(event.target.value); updateBlock(); };
    body().querySelectorAll("[data-strength-date]").forEach(button => button.onclick = () => {
      model.startDate = button.dataset.strengthDate === "monday" ? FleemanSchedule.nextMondayKey(new Date()) : FleemanSchedule.dateKey(new Date());
      $("#mesoStartDate").value = model.startDate;
      FormValidation.clearKey(body(),"mesocycle.startDate");
      edited();
    });
    body().querySelectorAll("[data-strength-mode]").forEach(button => button.onclick = () => {
      if (button.dataset.strengthMode === model.scheduleType) return;
      message = ""; validating = false;
      switchMode(button.dataset.strengthMode);
      rerender('[data-strength-mode="' + button.dataset.strengthMode + '"]');
    });
    $("#strengthStartingSplit").onchange = event => { recovery.split = event.target.value; };
    $("#strengthFillCalendar").onclick = () => {
      const split = $("#strengthStartingSplit").value;
      if ((model.schedule.some(training) || Object.keys(recovery.restWorkouts).length) &&
        !confirm("Replace this calendar’s workouts with the selected split? Your saved library workouts won’t change.")) return;
      if (!applySplit(split)) { showMessage(message); return; }
      validating = false; edited(); message = "Calendar filled.";
      rerender('[data-strength-day="' + selected() + '"]');
    };
  }

  function updateBlock() {
    rebuildTotals(); edited();
    $("#strengthBlockSummary").textContent = blockText();
  }

  function showValidation(result) {
    FormValidation.apply(body(),result,{summaryTitle:"Check your strength program:",focusDelay:20});
  }

  function review() {
    edited();
    rebuildTotals();
    const result = resultFor(model);
    if (!result.isValid) {
      validating = true; reviewing = false;
      const match = /^schedule\.(\d+)\./.exec(result.summary[0]?.field || "");
      const slot = match && model.schedule[Number(match[1])];
      if (slot) positionUI(positionOf(slot,Number(match[1])),true);
      rerender();
      showValidation(result);
      return;
    }
    validating = false;
    reviewing = true;
    rerender("#strengthBackToCalendar");
    mesoDialogCard().scrollTop = 0;
  }

  function render() {
    if (!owns(mesoBuilder)) { $("#mesocycleStepIndicator").hidden = false; return false; }
    model.schedule.filter(training).forEach(slot => targetMetadata(slot.workout));
    mesoStep = reviewing ? 5 : 3; // Legacy capture is limited to the old basics step.
    $("#mesocycleStepIndicator").hidden = true;
    const actions = $("#mesocycleBuilderActions");
    if (reviewing) {
      if (rolling()) renderRollingReview(body());
      else renderMesoReview(body());
      body().querySelector("h3").textContent = "Review strength program";
      const overview = document.createElement("section");
      overview.className = "strength-calendar-board strength-calendar-review";
      overview.innerHTML = '<div class="strength-calendar-heading"><h3>' + boardTitle() + '</h3><p class="small-note">' + countLabel() + '</p></div>';
      overview.appendChild(calendarTiles());
      body().querySelector("h3").after(overview);
      actions.innerHTML = '<button type="button" id="strengthBackToCalendar" class="secondary-button">Edit calendar</button><button type="button" id="mesoDraft" class="secondary-button">Save draft</button><button type="button" id="mesoStart" class="primary-button">Start mesocycle</button>';
      $("#strengthBackToCalendar").onclick = () => { reviewing = false; rerender('[data-strength-day="' + selected() + '"]'); };
      $("#mesoStart").onclick = () => activateMesocycle(model);
    } else {
      const result = validating ? resultFor(model) : null;
      renderSetup(result);
      actions.innerHTML = '<button type="button" id="mesoDraft" class="secondary-button">Save draft</button><button type="button" id="strengthReviewDraft" class="primary-button">Review draft</button>';
      $("#strengthReviewDraft").onclick = review;
      if (result && !result.isValid) FormValidation.apply(body(),result,{summaryTitle:"Check your strength program:",focus:false});
    }
    $("#mesoDraft").onclick = saveDraft;
    if (renderFocus) {
      $(renderFocus)?.focus({preventScroll:true});
      renderFocus = "";
    }
    return true;
  }

  const activate = activateMesocycle;
  activateMesocycle = function (mesocycle) {
    if (!canUse(mesocycle)) return activate(mesocycle);
    const result = resultFor(mesocycle);
    if (!result.isValid) {
      if (!owns(mesocycle)) openMesocycleBuilder(mesocycle);
      return review();
    }
    if (!mesocycle.calendarDraft && !owns(mesocycle)) return activate(mesocycle);
    // Retain any saved draft preferences if activation is blocked by another active Strength block.
    if (data.mesocycles.active && data.mesocycles.active.id !== mesocycle.id) {
      alert("End, complete, or return the active mesocycle to drafts before starting another.");
      return;
    }
    if (owns(mesocycle)) persistMesoDraft({force:true,announce:false});
    const clean = copy(mesocycle);
    delete clean.calendarDraft;
    return activate(clean);
  };

  window.FleemanStrengthCalendar = {prepare,render,owns,hasChanges:() => draftEdited};
})();
