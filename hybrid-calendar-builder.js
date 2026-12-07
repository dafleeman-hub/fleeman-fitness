(function (root) {
  "use strict";
  const Config = root.FleemanHybridConfig;
  const Scheduler = root.FleemanHybridScheduler;
  const Adapter = root.FleemanHybridStrengthAdapter;
  const Stress = root.FleemanHybridStress;
  const RUN_GUIDANCE = { rpe: "Perceived effort (RPE)", "pace-rpe": "Pace + RPE", "heart-rate-rpe": "Heart rate + RPE", "pace-heart-rate-rpe": "Pace + heart rate + RPE" };
  const LIMITATIONS = ["Knee", "Shin", "Achilles / calf", "Foot / plantar", "Hip", "Lower back", "Other"];
  const lift = session => session.type === "strength";
  const run = session => session.type === "run" || session.type === "recovery";
  const sessions = plan => plan?.schedule?.flatMap(day => day.sessions) || [];
  const clone = value => structuredClone(value);
  // Calendar starting counts are intentionally conservative for runners without a baseline.
  const priorityCounts = priority => ({
    strengthSessionsTarget: Config.PRIORITIES[priority].strengthSessions,
    runningSessionsTarget: priority === "running" || priority === "race" ? 3 : 2
  });

  function create({ getData, persist, defaultBuilder, commit, startDate, today, field, html, priorities, refreshMetrics }) {
    let draft = null, trigger = null, panel = "", picker = "", editingRun = false, notice = "";
    const q = selector => document.querySelector(selector);
    const form = () => q("#hybridBuilderForm");
    const dialog = () => q("#hybridBuilderDialog");
    const selectedDay = () => draft.calendarPlan?.schedule[draft.calendarSelectedDay];
    const rolling = () => draft.scheduleType === "rolling";
    const period = () => rolling() ? "cycle" : "week";
    const key = () => JSON.stringify([
      draft.hybridPriority, draft.scheduleType, draft.availableDays, draft.rollingCycleLength, draft.rollingNormalCycles,
      draft.calendarDayLimit, draft.strengthSessionsTarget, draft.runningSessionsTarget, draft.twoADayPreference,
      draft.startTiming, draft.preferredTrainingTimes, draft.runPrescriptionStyle, draft.runningIntensityDisplay, draft.runningBaseline,
      draft.raceGoal, draft.recoveryPreferences, draft.schedulingPreferences, draft.advanced
    ]);
    const isCurrent = () => draft.calendarPlan && draft.calendarKey === key();
    const runSettingsLabel = () => (draft.runPrescriptionStyle === "time" ? "Time" : "Distance") + " · " + RUN_GUIDANCE[draft.runningIntensityDisplay];
    const available = () => rolling() ? draft.rollingCycleLength : draft.availableDays.length;
    const trainingDays = () => Math.min(available(), (rolling() ? 0 : draft.calendarDayLimit) || draft.strengthSessionsTarget + draft.runningSessionsTarget);
    const workoutFor = session => draft.calendarPlan.strengthWorkouts.find(workout => workout.id === session.workoutId);
    const matchingSavedPrograms = () => {
      const { active, drafts, completed } = getData().mesocycles || {};
      return [...(drafts || []), active, ...(completed || [])].filter(p => p?.schedule?.some(day => day.workout?.exercises?.length));
    };
    const option = (value, label, current) => `<option value="${html(value)}" ${String(value) === String(current) ? "selected" : ""}>${html(label)}</option>`;
    const select = (path, name, entries, value) => field(path, name, `<select data-setting="${path}">${entries.map(entry => Array.isArray(entry) ? option(entry[0],entry[1],value) : option(entry,entry,value)).join("")}</select>`);
    const input = (path, name, value, attributes = "", type = "text") => field(path, name, `<input data-setting="${path}" type="${type}" value="${html(value)}" ${attributes}>`);
    const num = (path, name, value, min, max, step = 1) => input(path, name, value, `min="${min}" max="${max}" step="${step}" inputmode="${step === 1 ? "numeric" : "decimal"}"`, "number");
    const countOptions = n => Array.from({ length: n }, (_, i) => i + 1);
    const weekdays = [["", "No preference"], ...Config.WEEKDAY_IDS.map((id, index) => [id, Config.DAYS[index]])];

    function normalize(priority, source, program) {
      const base = defaultBuilder(priority);
      if (!source && !program) {
        base.availableDays = [0, 1, 3, 4, 6];
        Object.assign(base, priorityCounts(priority));
      }
      const model = { ...base, ...clone(source || {}) };
      for (const key of ["runningBaseline", "advanced", "raceGoal", "recoveryPreferences", "schedulingPreferences"]) model[key] = { ...base[key], ...(source?.[key] || {}) };
      model.hybridPriority = Object.hasOwn(priorities, model.hybridPriority) ? model.hybridPriority : priority;
      model.scheduleType = model.scheduleType === "rolling" ? "rolling" : "weekly";
      model.availableDays = [...new Set((model.availableDays || []).map(Config.dayIndex).filter(day => day >= 0))].sort((a, b) => a - b);
      for (const key of ["longRunDay","heavyLowerDay","restDay"]) model.schedulingPreferences[key] = Config.weekdayId(model.schedulingPreferences[key]);
      const oldWorkouts = model.strengthSourceMode === "generated" ? model.generatedStrengthWorkouts || [] : model.strengthWorkoutSnapshots || [];
      model.strengthWorkoutSnapshots = clone(program?.strengthWorkouts || oldWorkouts).filter(workout => workout?.exercises?.length);
      model.strengthSessionsTarget = Number(model.strengthSessionsTarget) || (program?.strengthWorkouts || oldWorkouts).length || Adapter.autoWorkoutCount(priority);
      model.runningSessionsTarget = Number(model.runningSessionsTarget) || Number(program?.loadSummary?.runningSessions) || Scheduler.sessionTargets({ ...model, calendarExactTargets: false }).running;
      model.strengthSourceMode = "mine";
      model.calendarExactTargets = true;
      model.calendarDayLimit ??= source?.trainingDays && source.trainingDays < model.availableDays.length ? source.trainingDays : 0;
      model.calendarSelectedDay ||= 0;
      model.runPrescriptionStyle = model.runPrescriptionStyle === "time" ? "time" : "distance";
      if (!Object.hasOwn(RUN_GUIDANCE, model.runningIntensityDisplay)) model.runningIntensityDisplay = "pace-rpe";
      if (program) model.calendarProgramId = program.id;
      if (program?.builderId) model.id = program.builderId;
      return model;
    }

    function schedulerSetup() {
      const { calendarPlan, calendarKey, calendarProgramId, calendarSelectedDay, ...setup } = draft;
      const count = trainingDays();
      return { ...setup, raceGoal: { ...setup.raceGoal, enabled: setup.hybridPriority === "race" || setup.raceGoal.enabled }, trainingDays: count, targetTrainingDays: count, selectedStrengthWorkoutCount: draft.strengthSessionsTarget, runHistory: getData().runHistory || [] };
    }

    function save() {
      draft.updatedAt = new Date().toISOString();
      getData().hybridBuilderDraft = clone(draft);
      persist();
      q("#hybridBuilderSaveStatus").textContent = "Draft saved on this device";
    }

    function avoided(exercise) {
      return String(draft.advanced.exercisesToAvoid || "").split(/[,;\n]/).map(term => term.trim().toLowerCase()).filter(Boolean)
        .some(term => String(exercise.name || "").toLowerCase().includes(term));
    }

    function suggestedWorkouts() {
      const preferred = Adapter.buildStrengthForMe(draft.hybridPriority, PREMADE_PROGRAM_TEMPLATES, templateExercisePrescription);
      const extras = PREMADE_PROGRAM_TEMPLATES.flatMap(template => Adapter.snapshotsFromTemplate(template, templateExercisePrescription));
      const unique = new Set();
      return [...preferred, ...extras].filter(workout => !unique.has(workout.name) && unique.add(workout.name)).map(workout => ({
        ...workout, exercises: workout.exercises.filter(exercise => !avoided(exercise)),
        hybridSource: { ...workout.hybridSource, type: "calendar-suggested" }
      })).filter(workout => workout.exercises.length);
    }

    function validation() {
      const errors = [];
      const race = draft.raceGoal;
      const days = trainingDays(), total = draft.strengthSessionsTarget + draft.runningSessionsTarget;
      const doubles = draft.twoADayPreference !== "no";
      if (![draft.strengthSessionsTarget, draft.runningSessionsTarget].every(n => Number.isInteger(n) && n >= 1)) errors.push("Choose at least one lift and one run.");
      if (rolling() && (!(draft.rollingCycleLength >= 3 && draft.rollingCycleLength <= 21) || !(draft.rollingNormalCycles >= 1 && draft.rollingNormalCycles <= 20))) errors.push("Use 3–21 days per rolling cycle and 1–20 cycles.");
      if (!days) errors.push("Select at least one available weekday.");
      else if (total > days * (doubles ? 2 : 1) || Math.max(draft.strengthSessionsTarget, draft.runningSessionsTarget) > days) errors.push("The lifts and runs don’t fit the selected days. Add days, allow lift + run days, or reduce the session counts.");
      if (draft.runningSessionsTarget > draft.advanced.maximumRunningDays) errors.push("The run count exceeds Maximum running days in Advanced. Raise that limit or choose fewer runs.");
      if (draft.runningBaseline.weeklyMileage > 0 && draft.runningBaseline.longestRun > draft.runningBaseline.weeklyMileage) errors.push("Longest recent run cannot exceed the current weekly distance in Run Settings.");
      if ((race.enabled || draft.hybridPriority === "race") && (!race.date || race.date <= today())) errors.push("Choose a future race date.");
      if ((race.enabled || draft.hybridPriority === "race") && race.goal === "Target finish time" && !race.targetTime.trim()) errors.push("Enter a target finish time for the race goal.");
      for (const control of form().querySelectorAll('input[type="number"]')) {
        if (!control.validity.valid) errors.push("Check " + control.closest("label")?.querySelector("span")?.textContent.toLowerCase() + ".");
      }
      if (errors.length) throw new Error(errors[0]);
    }

    function suggest() {
      validation();
      const existing = draft.strengthWorkoutSnapshots.slice(0, draft.strengthSessionsTarget);
      const suggestions = existing.length < draft.strengthSessionsTarget ? suggestedWorkouts() : [];
      if (existing.length < draft.strengthSessionsTarget && !suggestions.length) throw new Error("No suggested workouts match your exercise preferences. Adjust Exercises to avoid or import a Strength plan.");
      const workouts = Array.from({ length: draft.strengthSessionsTarget }, (_, index) => existing[index] || suggestions[(index - existing.length) % suggestions.length]);
      const seen = new Set();
      const copies = workouts.map(workout => {
        const chosen = seen.has(workout.id) ? Adapter.snapshotWorkout(workout, workout.hybridSource?.type || "calendar-suggested", workout.id) : workout;
        seen.add(chosen.id);
        return chosen;
      });
      if (copies.some(workout => workout.exercises.some(avoided))) throw new Error("A selected workout contains an exercise to avoid. Edit that lift on the calendar or adjust your preferences before suggesting again.");
      const setup = schedulerSetup();
      const { inventory, ...planned } = Scheduler.generateHybridSchedule(setup, copies);
      if (planned.loadSummary.strengthSessions !== draft.strengthSessionsTarget || planned.loadSummary.runningSessions !== draft.runningSessionsTarget) throw new Error("The scheduler did not place all requested sessions. Review your availability and workout preferences.");
      draft.strengthWorkoutSnapshots = [...copies, ...draft.strengthWorkoutSnapshots.slice(draft.strengthSessionsTarget)];
      draft.calendarPlan = { ...planned, scheduleType: draft.scheduleType, strengthWorkouts: clone(copies) };
      draft.calendarKey = key();
      draft.calendarSelectedDay = planned.schedule.find(day => day.sessions.some(lift))?.dayIndex || 0;
      panel = ""; picker = ""; editingRun = false;
      notice = "Calendar ready. Tap a day to customize it.";
      save();
      render("[data-calendar-day='" + draft.calendarSelectedDay + "']");
    }

    function runSettings() {
      const b = draft.runningBaseline, a = draft.advanced, unit = draft.runningDistanceUnit === "km" ? "km" : "mi";
      return `<section id="hybridCalendarRunSettings" class="hybrid-calendar-options" ${panel === "runs" ? "" : "hidden"}><h3>Run Settings</h3><div class="hybrid-calendar-fields">
        ${select("runPrescriptionStyle","Main run target",[["distance","Distance"],["time","Time"]],draft.runPrescriptionStyle)}
        ${select("runningIntensityDisplay","How to guide intensity",Object.entries(RUN_GUIDANCE),draft.runningIntensityDisplay)}
        ${draft.runningIntensityDisplay.includes("pace") ? input("advanced.knownEasyPace","Known easy pace (optional)",a.knownEasyPace,`placeholder="e.g. 10:30/${unit}"`) : ""}
        ${draft.runningIntensityDisplay.includes("heart-rate") ? input("advanced.heartRateZones","Heart-rate zones (optional)",a.heartRateZones,'placeholder="e.g. Z2: 125–145 bpm"') : ""}
      </div><h4>Current running baseline</h4><div class="hybrid-calendar-fields">
        ${select("runningBaseline.runsPerWeek","Current runs per week",[[0,"0"],1,2,3,4,[5,"5+"]],b.runsPerWeek)}
        ${num("runningBaseline.weeklyMileage",`Current ${unit} per week`,b.weeklyMileage,0,300,.1)}
        ${num("runningBaseline.longestRun",`Longest recent run (${unit})`,b.longestRun,0,100,.1)}
        ${select("runningBaseline.consistency","Running consistency",[["not-running","Not currently running"],["under-3-months","Less than 3 months"],["3-12-months","3–12 months"],["1-3-years","1–3 years"],["3-plus-years","3+ years"]],b.consistency)}
      </div><details><summary>More running details</summary><div class="hybrid-calendar-fields">
        ${select("runningBaseline.experience","Running experience",["New to running","Beginner","Recreational","Experienced"],b.experience)}
        ${select("runningBaseline.recentPerformanceDistance","Recent performance distance",[["","Not set"],"1 mile","2 mile","5K","10K","Half Marathon","Marathon","Other"],b.recentPerformanceDistance)}
        ${input("runningBaseline.recentPerformanceTime","Recent time (optional)",b.recentPerformanceTime,'placeholder="HH:MM:SS or MM:SS"')}
        ${select("schedulingPreferences.runningSurface","Running surface",["Mixed","Road","Track","Trail","Treadmill"],draft.schedulingPreferences.runningSurface)}
      </div></details><p class="small-note">These settings guide the run. The run log still records distance, duration, pace, heart rate, effort, and notes.</p>
      <button type="button" class="secondary-button compact" data-calendar-panel="runs">Done</button></section>`;
    }

    function scheduleSettings() {
      const s = draft.schedulingPreferences, a = draft.advanced, r = draft.recoveryPreferences;
      return `<section id="hybridCalendarPreferences" class="hybrid-calendar-options" ${panel === "schedule" ? "" : "hidden"}><h3>Schedule Preferences</h3><div class="hybrid-calendar-fields">
        ${select("startTiming","When to start",[["today","Start today"],["monday","Start next Monday"]],draft.startTiming)}
        ${select("twoADayPreference","Lift + run on the same day",[["no","No"],["occasionally","Occasionally"],["yes","Yes"]],draft.twoADayPreference)}
        ${select("preferredTrainingTime","Preferred training time",[["morning","Morning"],["afternoon","Afternoon"],["evening","Evening"]],draft.preferredTrainingTimes?.[0])}
        ${rolling() ? "" : select("calendarDayLimit","Training-day limit",[[0,"Use available days"],...countOptions(7)],draft.calendarDayLimit)
          + select("schedulingPreferences.longRunDay","Preferred long-run day",weekdays,s.longRunDay)
          + select("schedulingPreferences.heavyLowerDay","Preferred heavy lower day",weekdays,s.heavyLowerDay)
          + select("schedulingPreferences.restDay","Preferred rest day",weekdays,s.restDay)}
      </div><details class="advanced-options"><summary>Recovery &amp; advanced</summary>
        <fieldset class="hybrid-calendar-limitations"><legend>Training limitations</legend>
          ${LIMITATIONS.map(item => `<label><input type="checkbox" data-limitation value="${html(item)}" ${r.limitations.includes(item) ? "checked" : ""}> ${html(item)}</label>`).join("")}
        </fieldset><div class="hybrid-calendar-fields">
          ${select("recoveryPreferences.sleep","Typical sleep",["poor","fair","good","great"],r.sleep)}
          ${select("recoveryPreferences.fatigue","Typical fatigue",["low","normal","high"],r.fatigue)}
          ${input("advanced.exercisesToAvoid","Exercises to avoid",a.exercisesToAvoid,'placeholder="Separate exercises with commas"')}
          ${select("advanced.preferredSplit","Preferred split",[["auto","Let the app decide"],"Upper / Lower","Full Body","Push / Pull / Legs"],a.preferredSplit)}
          ${num("advanced.sessionDuration","Strength session limit (min)",a.sessionDuration,20,180)}
          ${num("advanced.maximumRunningDays","Maximum running days",a.maximumRunningDays,1,7)}
          ${select("advanced.speedworkPreference","Speedwork preference",[["auto","Automatic"],["none","No speedwork"],["strides","Strides first"],["structured","Structured"]],a.speedworkPreference)}
          ${num("advanced.preferredLongRunDuration","Preferred long run (min)",a.preferredLongRunDuration,20,300)}
          ${num("advanced.maxConsecutiveDays","Max consecutive training days",a.maxConsecutiveDays,1,7)}
          ${num("advanced.hoursBetweenMajor","Hours between hard sessions",a.hoursBetweenMajor,3,72)}
          ${select("advanced.stressDistribution","Stress distribution",[["spread","Spread stress"],["balanced","Balanced"]],a.stressDistribution)}
        </div><p class="small-note">Day-of-workout readiness is still checked separately.</p></details>
        <button type="button" class="secondary-button compact" data-calendar-panel="schedule">Done</button></section>`;
    }

    function raceSettings() {
      const race = draft.raceGoal, required = draft.hybridPriority === "race";
      return `<section class="hybrid-calendar-race">${required ? '<h3>Race goal</h3>' : `<label class="hybrid-inline-check"><input type="checkbox" data-setting="raceGoal.enabled" ${race.enabled ? "checked" : ""}> Add a race goal</label>`}
        ${required || race.enabled ? `<div class="hybrid-calendar-fields">
          ${select("raceGoal.distance","Race distance",["5K","10K","Half Marathon","Marathon","Other"],race.distance)}
          ${input("raceGoal.date","Race date",race.date,"","date")}
          ${select("raceGoal.goal","Race goal",["Finish comfortably","Improve previous time","Target finish time"],race.goal)}
          ${race.goal === "Target finish time" ? input("raceGoal.targetTime","Target finish time",race.targetTime,'placeholder="e.g. 1:55:00"') : ""}
        </div>` : ""}</section>`;
    }

    function setupMarkup() {
      const count = Math.max(7, draft.strengthSessionsTarget);
      return `<section class="hybrid-calendar-setup"><h3>Build your training calendar</h3><div class="hybrid-calendar-fields">
        ${select("hybridPriority","Training priority",Object.entries(priorities),draft.hybridPriority)}
        ${select("scheduleType","Schedule",[["weekly","Weekly"],["rolling","Rolling cycle"]],draft.scheduleType)}
        ${select("strengthSessionsTarget",`Lifts per ${period()}`,countOptions(count),draft.strengthSessionsTarget)}
        ${select("runningSessionsTarget",`Runs per ${period()}`,countOptions(5),draft.runningSessionsTarget)}
        ${rolling() ? num("rollingCycleLength","Days in a rolling cycle",draft.rollingCycleLength,3,21) + num("rollingNormalCycles","Number of cycles",draft.rollingNormalCycles,1,20) : ""}
      </div>
      ${rolling() ? "" : `<fieldset class="hybrid-calendar-availability"><legend>Available weekdays</legend><div>${Config.DAYS.map((day,index) => `<label class="day-check"><input type="checkbox" data-calendar-available value="${index}" aria-label="${day}" ${draft.availableDays.includes(index) ? "checked" : ""}><span>${day.slice(0,3)}</span></label>`).join("")}</div></fieldset>`}
      <div class="hybrid-calendar-controls">
        <button class="secondary-button compact" type="button" data-calendar-panel="runs" aria-controls="hybridCalendarRunSettings" aria-expanded="${panel === "runs"}">Run Settings</button>
        <button class="secondary-button compact" type="button" data-calendar-panel="schedule" aria-controls="hybridCalendarPreferences" aria-expanded="${panel === "schedule"}">Schedule Preferences</button>
        <span class="small-note" id="hybridCalendarRunLabel">${html(runSettingsLabel())}</span>
      </div>
      ${runSettings()}${scheduleSettings()}${raceSettings()}
      <div class="hybrid-calendar-controls">
        <button class="primary-button compact" type="button" id="suggestHybridCalendar">Suggest schedule</button>
        <button class="secondary-button compact" type="button" data-calendar-picker="plan" aria-expanded="${picker === "plan"}">Import Strength plan</button>
        <span id="hybridCalendarCapacity" class="small-note" role="status"></span>
      </div>
      ${picker === "plan" ? `<section class="hybrid-calendar-options" aria-label="Import strength workouts"><h4>Import Strength workouts</h4><p class="small-note">Copies the lifts into this draft, then lets you suggest a schedule. The original plan isn’t changed.</p>
        ${matchingSavedPrograms().map(program => `<button type="button" class="secondary-button compact" data-calendar-import="${html(program.id)}">${html(program.name)}</button>`).join("") || '<p class="small-note">No saved Strength plans yet.</p>'}
        <label>Quick Start template<select id="hybridCalendarQuickStart">${PREMADE_PROGRAM_TEMPLATES.map(template => option(template.id,template.name,"")).join("")}</select></label>
        <button type="button" class="secondary-button compact" data-calendar-action="quick">Use template workouts</button>
      </section>` : ""}
      <p id="hybridCalendarError" class="form-error" role="alert" hidden></p></section>`;
    }

    function runTarget(session) {
      return session.prescriptionStyle === "time" ? `${session.targetDuration} min` : `${Number(session.targetDistance).toFixed(1)} ${draft.runningDistanceUnit}`;
    }

    function liftMarkup(session, day) {
      const workout = workoutFor(session);
      if (!workout) return '<p class="form-error">This lift is missing a workout. Suggest the schedule again.</p>';
      return `<div class="hybrid-calendar-session" data-calendar-workout="${html(workout.id)}">
        <h4>${html(workout.name)}</h4><p class="small-note">${workout.exercises.length} exercises · ${html(session.subtype)}${workout.hybridSource?.type === "calendar-suggested" ? " · Suggested workout" : ""}</p>
        <div class="hybrid-calendar-controls">
          <button type="button" class="secondary-button compact" data-calendar-action="preview">Preview</button>
          <button type="button" class="secondary-button compact" data-calendar-picker="saved" aria-expanded="${picker === "saved"}">Use saved workout</button>
          <button type="button" class="secondary-button compact" data-calendar-action="custom">Build workout</button>
          <button type="button" class="secondary-button compact" data-calendar-action="edit">Edit workout</button>
          <button type="button" class="secondary-button compact" data-calendar-action="auto">Suggest workout</button>
        </div>
        ${picker === "saved" ? `<div class="hybrid-calendar-fields"><label>Saved workouts<select id="hybridCalendarSavedWorkout">${getData().workouts.filter(workout => workout.exercises?.length).map(workout => option(workout.id,workout.name,"")).join("")}</select></label>
          <button type="button" class="primary-button compact" data-calendar-action="saved">Use on ${html(day.day)}</button></div>` : ""}
        ${moveControl(session,day)}
      </div>`;
    }

    function runMarkup(session, day) {
      const guidance = [`RPE ${session.rpeTarget}`,session.paceTarget,session.heartRateTarget].filter(Boolean).join(" · ");
      const unit = draft.runningDistanceUnit;
      return `<div class="hybrid-calendar-session" data-calendar-run="${html(session.id)}"><h4>${html(session.title)}</h4>
        <p class="small-note">${html(runTarget(session))} · ${html(guidance)}</p>
        <button type="button" class="secondary-button compact" data-calendar-action="edit-run" aria-expanded="${editingRun}">Edit run</button>
        ${editingRun ? `<div class="hybrid-calendar-fields"><label>Run type<select id="hybridCalendarRunType">${Object.keys(Config.RUN_BASE_STRESS).map(type => option(type,type,session.runType)).join("")}</select></label>
          <label>Distance (${unit})<input id="hybridCalendarRunDistance" type="number" min=".1" max="300" step=".1" value="${session.targetDistance}"></label>
          <label>Duration (min)<input id="hybridCalendarRunMinutes" type="number" min="10" max="600" value="${session.targetDuration}"></label>
          <button type="button" class="secondary-button compact" data-calendar-action="save-run">Update run</button>
        </div>` : ""}
        ${moveControl(session,day)}
      </div>`;
    }

    function moveControl(session, source) {
      const maxPerDay = draft.twoADayPreference === "no" ? 1 : 2;
      const targetDays = draft.calendarPlan.schedule.filter(day => {
        if (day.dayIndex === source.dayIndex || (!rolling() && !draft.availableDays.includes(day.dayIndex))) return false;
        const placed = day.sessions.filter(item => item.type !== "rest");
        return placed.length < maxPerDay && !placed.some(lift(session) ? lift : run);
      });
      return targetDays.length ? `<div class="hybrid-calendar-move"><label>Move ${lift(session) ? "lift" : "run"} to<select data-calendar-destination><option value="">Choose a day</option>${targetDays.map(day => option(day.dayIndex,day.day,"")).join("")}</select></label>
        <button type="button" class="secondary-button compact" data-calendar-move="${html(session.id)}">Move</button></div>` : "";
    }

    function calendarMarkup() {
      const plan = draft.calendarPlan;
      if (!plan) return '<section class="hybrid-calendar-board"><h3>Your calendar</h3><p class="small-note">Choose the days and counts above, then suggest a schedule to see your lift, run, and rest days.</p></section>';
      const day = selectedDay();
      const warnings = plan.conflicts.filter(item => ["orange","red"].includes(item.rating));
      return `<section class="hybrid-calendar-board"><div class="hybrid-calendar-heading"><h3>${plan.scheduleType === "rolling" || plan.schedule[0]?.day.startsWith("Day ") ? plan.schedule.length + "-day rolling cycle" : "Weekly schedule"}</h3><span class="small-note">${plan.loadSummary.strengthSessions} lifts · ${plan.loadSummary.runningSessions} runs · ${plan.loadSummary.restDays} rest</span></div>
        <div class="hybrid-calendar-days" role="group" aria-label="Training calendar">${plan.schedule.map(day => {
          const strength = day.sessions.find(lift), running = day.sessions.find(run);
          const type = strength && running ? "both" : strength ? "lift" : running ? "run" : "rest";
          return `<button class="hybrid-calendar-day" type="button" data-calendar-day="${day.dayIndex}" data-kind="${type}" aria-pressed="${day.dayIndex === draft.calendarSelectedDay}">
            <span>${html(day.day)}</span><strong>${{both:"Lift + run",lift:"Lift day",run:"Run day",rest:"Rest day"}[type]}</strong>
            ${strength ? `<small>${html(strength.title)}</small>` : ""}
            ${running ? `<small>${html(running.title)} · ${html(runTarget(running))}</small>` : ""}
          </button>`;
        }).join("")}</div>
        ${day ? `<section class="hybrid-calendar-options" aria-label="Selected day"><h3>${html(day.day)}</h3>${day.sessions.filter(session => session.type !== "rest").map(session => lift(session) ? liftMarkup(session,day) : runMarkup(session,day)).join("") || '<p class="small-note">Rest day. Use a lift or run’s Move control to place a session here.</p>'}</section>` : ""}
        ${warnings.length ? `<details class="hybrid-calendar-warning"><summary>${warnings.length} training conflict${warnings.length === 1 ? "" : "s"} to review</summary><ul>${warnings.map(item => `<li>${html(item.message || item.reason)}</li>`).join("")}</ul></details>` : ""}
        <p class="small-note" role="status">${html(notice)}</p>
      </section>`;
    }

    function feedback() {
      const status = q("#hybridCalendarCapacity");
      if (!status) return;
      const count = draft.strengthSessionsTarget + draft.runningSessionsTarget, days = trainingDays();
      const fits = count <= days * (draft.twoADayPreference === "no" ? 1 : 2) && Math.max(draft.strengthSessionsTarget, draft.runningSessionsTarget) <= days;
      status.textContent = `${count} sessions · ${days} training days available${!fits ? " · adjust days or counts" : draft.calendarPlan && !isCurrent() ? " · suggest again to apply changes" : ""}`;
      status.classList.toggle("form-error", !fits);
      const review = q("#hybridBuilderNext");
      review.disabled = !isCurrent();
      review.title = review.disabled ? "Suggest a schedule with the current settings first" : "";
    }

    function render(focusSelector) {
      q("#hybridBuilderBody").innerHTML = setupMarkup() + calendarMarkup();
      feedback();
      if (focusSelector) q(focusSelector)?.focus();
    }

    function showError(error) {
      const errorBox = q("#hybridCalendarError");
      errorBox.textContent = error.message;
      errorBox.hidden = false;
      errorBox.scrollIntoView({ block:"nearest" });
    }

    function planChanged(message) {
      const plan = draft.calendarPlan, setup = schedulerSetup();
      const diagnostics = { ...plan, setup };
      refreshMetrics(diagnostics);
      for (const field of ["scheduleScore", "conflicts", "loadSummary", "scheduleNeedsReview"]) plan[field] = diagnostics[field];
      plan.score = diagnostics.scheduleScore;
      const long = plan.schedule.find(day => day.sessions.some(session => session.runType === "Long Easy Run"));
      const preference = plan.preferenceDecision;
      if (preference) {
        preference.scheduledDay = long?.day || "Not scheduled";
        preference.scheduledDayIndex = long?.dayIndex ?? null;
        preference.honored = long?.dayIndex === preference.preferredDayIndex;
        if (!preference.honored && long) preference.reason = "The current calendar reflects the edited session placement.";
      }
      plan.why = ["The calendar kept the days you selected and rechecked training stress after your edit.",
        long ? `The long run is on ${long.day}.` : null,
        preference && !preference.honored ? `Preferred long-run day: ${preference.preferredDay}. ${preference.reason}` : null].filter(Boolean);
      notice = message; picker = ""; editingRun = false;
      save();
      render("[data-calendar-day='" + draft.calendarSelectedDay + "']");
    }

    function replaceLift(session, workout) {
      if (!workout?.exercises?.length) throw new Error("Choose a workout with at least one exercise.");
      if (workout.exercises.some(avoided)) throw new Error("This workout includes an exercise you chose to avoid. Edit the workout or change the preference.");
      const plan = draft.calendarPlan, previousId = session.workoutId;
      const next = Scheduler.chooseStrengthWorkouts([workout], 1, draft.hybridPriority, schedulerSetup())[0];
      if (!next) throw new Error("This workout does not match the current Strength preferences.");
      Object.assign(session, { workoutId: workout.id, title: next.title, subtype: next.subtype, exerciseCount: next.exerciseCount, stress: next.stress, priority: next.priority });
      for (const list of [plan.strengthWorkouts,draft.strengthWorkoutSnapshots]) {
        const index = list.findIndex(item => item.id === previousId);
        if (index >= 0) list[index] = clone(workout); else list.push(clone(workout));
      }
      planChanged("Updated " + selectedDay().day + ". Its place on the calendar did not change.");
    }

    function changeLift(session, edit) {
      const day = selectedDay().day, original = edit ? workoutFor(session) : null;
      dialog().close();
      openWorkoutEditor(original ? clone(original) : null, {
        saveToLibrary: false,
        title: `${edit ? "Edit" : "Build"} ${day} workout`,
        onSave: workout => {
          dialog().showModal();
          try { replaceLift(session, edit ? { ...original, ...workout } : Adapter.snapshotWorkout(workout, "hybrid-custom", workout.id)); }
          catch (error) { showError(error); }
        },
        onCancel: () => { dialog().showModal(); q(`[data-calendar-action="${edit ? "edit" : "custom"}"]`)?.focus(); }
      });
    }

    function replaceRun(session) {
      const type = q("#hybridCalendarRunType").value;
      const distance = q("#hybridCalendarRunDistance"), duration = q("#hybridCalendarRunMinutes");
      if (![distance,duration].every(input => input.value && input.checkValidity())) throw new Error("Enter a valid distance and a duration from 10 to 600 minutes.");
      const setup = schedulerSetup();
      const next = { ...session, ...Scheduler.calculateRunPrescription(type, setup, setup.runningBaseline, { targetDistance: Number(distance.value), targetDuration: Number(duration.value) }) };
      Object.assign(next, { title:type, runType:type, effortGuidance:Scheduler.runEffort(type), structure:Scheduler.runStructure(type,next),
        priority:type === "Long Easy Run" || /Threshold|Intervals|Marathon Pace|Race/.test(type) ? "A" : "B",
        rpeTarget:({"Recovery Run":"2-3","Steady Run":"4-5","Marathon Pace":"5-6",Tempo:"6-7",Threshold:"7-8",Hills:"7-8",Intervals:"8-9",Race:"8-9"})[type] || "3-4" });
      if (type !== session.runType) delete next.strides;
      next.stress = Stress.calculateRunStress(next, setup.runningBaseline, setup.runHistory);
      Object.assign(session,next);
      planChanged("Run updated without moving it.");
    }

    function move(sessionId, destination) {
      if (!destination) throw new Error("Choose a destination before moving the session.");
      if (!isCurrent()) throw new Error("Suggest a schedule with the current settings before moving a session.");
      const plan = draft.calendarPlan;
      const result = Scheduler.rescheduleRemainingWeek({ ...plan, scheduleType: draft.scheduleType, hybridPriority: draft.hybridPriority, setup: schedulerSetup() },sessionId,Number(destination));
      if (Scheduler.exceedsMaxConsecutiveDays(result.program.schedule, draft.advanced.maxConsecutiveDays, rolling())) throw new Error("That move exceeds your consecutive training-day limit.");
      const findings = Scheduler.scoreHybridSchedule(result.program.schedule, schedulerSetup()).conflicts;
      const critical = findings.find(conflict => ["orange","red"].includes(conflict.rating) && [conflict.dayIndex, conflict.nextDayIndex].includes(Number(destination)));
      if (critical && !confirm(`${critical.message || critical.reason || "This move creates a training conflict."} Keep this move?`)) return;
      plan.schedule = result.program.schedule;
      draft.calendarSelectedDay = Number(destination);
      planChanged("Session moved to " + selectedDay().day + ".");
    }

    function importWorkouts(workouts) {
      if (!workouts.length) throw new Error("This plan has no lifting workouts to copy.");
      if (draft.strengthWorkoutSnapshots.some(workout => workout.hybridSource?.type !== "calendar-suggested") &&
        !confirm("Replace the lifting workouts in this draft? The originals in your Strength Library will stay unchanged.")) return;
      draft.strengthWorkoutSnapshots = workouts;
      draft.strengthSessionsTarget = workouts.length;
      draft.calendarKey = null;
      picker = "";
      notice = `${workouts.length} lifts copied. Suggest a schedule to place them.`;
      save();
      render("#suggestHybridCalendar");
    }

    function open(priority, openedBy, requestedProgram = null) {
      const data = getData();
      const existing = data.hybridBuilderDraft;
      const reusable = existing?.hybridPriority === priority && (!requestedProgram || existing.calendarProgramId === requestedProgram.id) ? existing : null;
      const program = requestedProgram || (!reusable ? data.hybridPrograms.drafts.find(program => program.hybridPriority === priority) : null);
      const useProgram = program && !reusable;
      draft = normalize(priority, reusable || program?.setup, useProgram ? program : null);
      trigger = openedBy;
      panel = ""; picker = ""; editingRun = false; notice = "";
      if (useProgram && program.schedule?.length && program.loadSummary) {
        const { schedule, conflicts, scheduleScore, loadSummary, why, racePhase, preferenceDecision, alternativesEvaluated, scheduleNeedsReview, strengthWorkouts } = program;
        draft.scheduleType = program.scheduleType || draft.scheduleType;
        if (rolling()) { draft.rollingCycleLength = schedule.length; draft.rollingNormalCycles = program.totalCycles || draft.rollingNormalCycles; }
        draft.strengthSessionsTarget = schedule.flatMap(day => day.sessions).filter(lift).length || draft.strengthSessionsTarget;
        draft.runningSessionsTarget = schedule.flatMap(day => day.sessions).filter(run).length || draft.runningSessionsTarget;
        draft.calendarPlan = clone({ schedule, scheduleType: draft.scheduleType, conflicts: conflicts || [], score:scheduleScore, loadSummary, why:why || [], racePhase, preferenceDecision, alternativesEvaluated, scheduleNeedsReview, strengthWorkouts: strengthWorkouts || draft.strengthWorkoutSnapshots });
        draft.calendarKey = key();
      }
      render();
      dialog().showModal();
      form().scrollTop = 0;
    }

    function dismiss() {
      dialog().close(); draft = null; trigger = null;
    }

    function close() {
      if (!draft) return;
      save();
      const focus = trigger;
      dismiss();
      renderProgramModeCards?.();
      (focus?.isConnected ? focus : q("#hybridProgramCards button"))?.focus({ preventScroll:true });
    }

    const numeric = new Set(["strengthSessionsTarget","runningSessionsTarget","calendarDayLimit","runningBaseline.runsPerWeek"]);
    const rerender = new Set(["scheduleType","hybridPriority","runningIntensityDisplay","raceGoal.enabled","raceGoal.goal"]);
    function updateField(event) {
      if (!draft) return;
      const target = event.target, path = target.dataset.setting;
      if (target.hasAttribute("data-calendar-available")) {
        draft.availableDays = [...form().querySelectorAll("[data-calendar-available]:checked")].map(input => Number(input.value));
      } else if (target.hasAttribute("data-limitation")) {
        const values = [...form().querySelectorAll("[data-limitation]:checked")].map(input => input.value);
        draft.recoveryPreferences.limitations = values.length ? values : ["None"];
      } else if (path === "preferredTrainingTime") {
        draft.preferredTrainingTimes = [target.value];
      } else if (path === "hybridPriority") {
        // The select emits input before change; apply the preset only once.
        if (event.type !== "change" || draft.hybridPriority === target.value || !Object.hasOwn(priorities, target.value)) return;
        draft.hybridPriority = target.value;
        Object.assign(draft, priorityCounts(target.value));
      } else if (path) {
        const parts = path.split("."), property = parts.pop(), parent = parts.reduce((obj, key) => obj[key], draft);
        parent[property] = target.type === "checkbox" ? target.checked : target.type === "number" || numeric.has(path) ? (target.value === "" ? "" : Number(target.value)) : target.value;
        if (path === "startTiming") draft.startDate = startDate(draft.startTiming);
      } else return;
      const error = q("#hybridCalendarError");
      error.hidden = true;
      if (event.type === "change" && rerender.has(path)) {
        const advancedOpen = Boolean(q(".hybrid-calendar-options .advanced-options[open]"));
        render(`[data-setting="${path}"]`);
        if (advancedOpen) q(".hybrid-calendar-options .advanced-options").open = true;
      } else {
        q("#hybridCalendarRunLabel").textContent = runSettingsLabel();
        feedback();
      }
      save();
    }

    function act(event) {
      if (!draft) return;
      const button = event.target.closest("button");
      if (!button) return;
      const { calendarPanel, calendarDay, calendarAction, calendarPicker, calendarImport, calendarMove } = button.dataset;
      try {
        if (button.id === "suggestHybridCalendar") return suggest();
        if (calendarPanel) {
          panel = panel === calendarPanel ? "" : calendarPanel;
          return render(`.hybrid-calendar-controls button[data-calendar-panel="${calendarPanel}"]`);
        }
        if (calendarDay != null) {
          draft.calendarSelectedDay = Number(calendarDay); picker = ""; editingRun = false; notice = "";
          save();
          return render(`[data-calendar-day="${calendarDay}"]`);
        }
        if (calendarPicker) { picker = picker === calendarPicker ? "" : calendarPicker; return render(`[data-calendar-picker="${calendarPicker}"]`); }
        if (calendarImport) return importWorkouts(Adapter.snapshotsFromStrengthProgram(matchingSavedPrograms().find(program => program.id === calendarImport)));
        if (calendarAction === "quick") return importWorkouts(Adapter.snapshotsFromTemplate(PREMADE_PROGRAM_TEMPLATES.find(template => template.id === q("#hybridCalendarQuickStart").value),templateExercisePrescription));
        if (calendarMove) return move(calendarMove,button.parentElement.querySelector("select").value);
        if (!calendarAction) return;
        const day = selectedDay(), strength = day?.sessions.find(lift), running = day?.sessions.find(run);
        if (calendarAction === "edit-run") { editingRun = !editingRun; return render(editingRun ? "#hybridCalendarRunType" : '[data-calendar-action="edit-run"]'); }
        if (calendarAction === "save-run" && running) return replaceRun(running);
        if (!strength) return;
        if (calendarAction === "preview") return openWorkoutPreview(workoutFor(strength), { trigger:button,startAction:null });
        if (calendarAction === "custom" || calendarAction === "edit") return changeLift(strength,calendarAction === "edit");
        if (calendarAction === "saved") {
          const source = getData().workouts.find(workout => workout.id === q("#hybridCalendarSavedWorkout").value);
          return replaceLift(strength,Adapter.snapshotWorkout(source,"saved-workout",source?.id));
        }
        if (calendarAction === "auto") {
          const suggestions = suggestedWorkouts();
          const index = suggestions.findIndex(workout => workout.name === strength.title);
          return replaceLift(strength,suggestions[(index + 1) % suggestions.length]);
        }
      } catch (error) { showError(error); }
    }

    function bind() {
      form().addEventListener("submit", event => event.preventDefault());
      form().addEventListener("input", updateField);
      form().addEventListener("change", updateField);
      q("#hybridBuilderBody").addEventListener("click",act);
      q("#hybridBuilderBack").addEventListener("click",close);
      q("#closeHybridBuilderButton").addEventListener("click",close);
      dialog().addEventListener("cancel",event => { event.preventDefault(); close(); });
      q("#hybridBuilderNext").addEventListener("click",() => {
        try {
          validation();
          if (!isCurrent()) throw new Error("Suggest the schedule with the current settings before reviewing.");
          if (draft.calendarPlan.strengthWorkouts.some(workout => workout.exercises.some(avoided))) throw new Error("Edit the workout that contains an exercise you chose to avoid before reviewing.");
          commit(draft,draft.calendarPlan);
        } catch (error) { showError(error); }
      });
    }

    return { open, dismiss, bind };
  }
  root.FleemanHybridCalendarBuilder = { create };
})(globalThis);
