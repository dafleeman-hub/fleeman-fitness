let chromium;
try { ({ chromium } = require("playwright")); }
catch { console.log("SKIP Hybrid calendar browser test: Playwright is not on this Node.js module path."); process.exit(0); }
const assert = require("node:assert/strict");
const url = process.env.FLEEMAN_TEST_URL || "http://127.0.0.1:8810/";

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_BROWSER_PATH || undefined });
  try {
    const context = await browser.newContext({ viewport: { width: 320, height: 844 } });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(url, { waitUntil: "domcontentloaded" });
    const dismiss = page.locator("#dismissOnboardingButton");
    if (await dismiss.isVisible()) await dismiss.click();
    // The install prompt is not relevant to this test, but offline assets are.
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    async function openBalanced() {
      const build = page.locator('[data-dock-view="programsView"]');
      if (!(await page.locator('[data-build-mode="hybrid"]').isVisible())) await build.click();
      if (!(await page.locator('[data-profile-id="balanced-hybrid"]').isVisible())) await page.locator('[data-build-mode="hybrid"]').click();
      await page.locator('[data-profile-id="balanced-hybrid"]').click();
    }
    const setting = name => page.locator('[data-setting="' + name + '"]');
    const priority = setting("hybridPriority");
    const action = name => page.locator('[data-calendar-action="' + name + '"]');
    const readDraft = () => page.evaluate(() => JSON.parse(localStorage.getItem(STORAGE_KEY)).hybridBuilderDraft);
    const visibleCounts = async () => Promise.all(["strengthSessionsTarget", "runningSessionsTarget"].map(async name => Number(await setting(name).inputValue())));
    function placements(draft) {
      return draft.calendarPlan.schedule.map(day => [day.dayIndex, day.sessions.map(session => ({ id: session.id, type: session.type }))]);
    }
    const library = await page.evaluate(() => JSON.stringify(data.workouts));
    await openBalanced();
    assert.equal(await page.getByRole("heading", { name: "Build your training calendar" }).count(), 1);
    assert.deepEqual(await visibleCounts(), [3, 2], "the fresh draft uses the same counts as the priority dropdown");
    for (const [value, counts] of [["strength", [4, 2]], ["running", [2, 3]], ["race", [2, 3]], ["balanced", [3, 2]]]) {
      await priority.selectOption(value);
      assert.deepEqual(await visibleCounts(), counts, value + " immediately updates both count fields");
      const saved = await readDraft();
      assert.equal(saved.hybridPriority, value);
      assert.deepEqual([saved.strengthSessionsTarget, saved.runningSessionsTarget], counts);
    }
    await setting("scheduleType").selectOption("rolling");
    await priority.selectOption("running");
    assert.deepEqual(await visibleCounts(), [2, 3], "priority updates counts in rolling cycles too");
    await setting("strengthSessionsTarget").selectOption("5");
    await setting("runningSessionsTarget").selectOption("4");
    await setting("scheduleType").selectOption("weekly");
    assert.deepEqual(await visibleCounts(), [5, 4], "manually edited counts are kept when an unrelated setting changes");
    await priority.selectOption("balanced");
    await page.locator('.hybrid-calendar-controls [data-calendar-panel="runs"]').click();
    assert.deepEqual(await setting("runningIntensityDisplay").locator("option").evaluateAll(options => options.map(option => option.value)),
      ["rpe", "pace-rpe", "heart-rate-rpe", "pace-heart-rate-rpe"]);
    await setting("runPrescriptionStyle").selectOption("time");
    await setting("runningIntensityDisplay").selectOption("pace-heart-rate-rpe");
    await setting("advanced.knownEasyPace").fill("10:30");
    await setting("advanced.heartRateZones").fill("Z2: 125–145 bpm");
    await setting("runningBaseline.runsPerWeek").selectOption("2");
    await setting("runningBaseline.weeklyMileage").fill("6");
    await setting("runningBaseline.longestRun").fill("3");
    await page.locator('.hybrid-calendar-controls [data-calendar-panel="schedule"]').click();
    await setting("startTiming").selectOption("monday");
    await setting("twoADayPreference").selectOption("no");
    await setting("calendarDayLimit").selectOption("2");
    await page.locator("#suggestHybridCalendar").click();
    assert.match(await page.locator("#hybridCalendarError").innerText(), /don.t fit/);
    assert.equal(await page.locator("#hybridBuilderNext").isDisabled(), true);
    await setting("calendarDayLimit").selectOption("0");
    await page.locator("#suggestHybridCalendar").click();
    const before = await readDraft();
    assert.ok(before.calendarPlan, await page.locator("#hybridCalendarError").textContent());
    assert.equal(before.calendarPlan.schedule.length, 7);
    const beforeSessions = before.calendarPlan.schedule.flatMap(day => day.sessions);
    assert.equal(beforeSessions.filter(session => session.type === "strength").length, before.strengthSessionsTarget);
    const runs = beforeSessions.filter(session => session.type === "run" || session.type === "recovery");
    assert.equal(runs.length, before.runningSessionsTarget);
    assert.ok(runs.every(run => run.prescriptionStyle === "time" && run.intensityDisplay === "pace-heart-rate-rpe" && run.targetDuration > 0));
    await page.locator('.hybrid-calendar-day[data-kind="lift"]').first().click();
    await action("preview").click();
    await page.locator("#workoutPreviewDialog").waitFor({ state: "visible", timeout: 3000 });
    await page.keyboard.press("Escape");
    await page.locator('[data-calendar-picker="saved"]').click();
    await page.locator("#hybridCalendarSavedWorkout").selectOption("push-a");
    await action("saved").click();
    const saved = await readDraft();
    assert.deepEqual(placements(saved), placements(before), "choosing a saved lift does not move sessions");
    assert.ok(saved.calendarPlan.strengthWorkouts.some(workout => workout.hybridSource?.id === "push-a"));
    await action("custom").click();
    await page.locator("#workoutNameInput").fill("Calendar Custom Lift");
    await page.locator(".exercise-name").fill("Goblet Squat");
    await page.locator("#workoutForm button[type='submit']").click();
    assert.match(await page.locator('[aria-label="Selected day"]').innerText(), /Calendar Custom Lift/i);
    const edited = await readDraft();
    assert.deepEqual(placements(edited), placements(before), "building a custom lift does not move sessions");
    assert.equal(await page.evaluate(() => JSON.stringify(data.workouts)), library, "editing does not mutate the library");
    await priority.selectOption("strength");
    assert.equal(await page.locator("#hybridBuilderNext").isDisabled(), true, "changing priorities requires an explicit new suggestion before review");
    assert.deepEqual(placements(await readDraft()), placements(edited), "changing priority does not overwrite the calendar");
    assert.deepEqual((await readDraft()).strengthWorkoutSnapshots, edited.strengthWorkoutSnapshots, "custom workouts are retained");
    await priority.selectOption("balanced");
    await page.locator('.hybrid-calendar-day[data-kind="run"]').first().click();
    await action("edit-run").click();
    await page.locator("#hybridCalendarRunMinutes").fill("42");
    await action("save-run").click();
    assert.match(await page.locator('[aria-label="Selected day"]').innerText(), /42 min/);
    await setting("runningSessionsTarget").selectOption("3");
    await page.locator("#closeHybridBuilderButton").click();
    await context.setOffline(true);
    await page.reload({ waitUntil: "domcontentloaded" });
    if (await dismiss.isVisible()) await dismiss.click();
    await openBalanced();
    assert.match(await page.locator("#hybridCalendarRunLabel").innerText(), /Time · Pace \+ heart rate \+ RPE/);
    assert.match(await page.locator(".hybrid-calendar-days").innerText(), /Calendar Custom Lift/i);
    assert.deepEqual(await visibleCounts(), [3, 3], "manually edited counts persist across a refresh");
    await setting("runningSessionsTarget").selectOption("2");
    await page.locator("#hybridBuilderNext").click();
    assert.match(await page.locator("#hybridProgramBody").innerText(), /Calendar Custom Lift/i);
    const reviewed = await page.evaluate(() => data.hybridPrograms.drafts[0]);
    assert.equal(reviewed.startTiming, "monday");
    assert.equal(reviewed.scheduleScore > 0, true);
    assert.equal(await page.evaluate(() => data.hybridPrograms.active), null, "review does not activate the program");
    await page.locator('[data-program-action="edit"]').click();
    assert.match(await page.locator(".hybrid-calendar-days").innerText(), /Calendar Custom Lift/i);
    await page.locator("#closeHybridBuilderButton").click();
    await page.evaluate(() => {
      const draft = data.hybridBuilderDraft;
      delete draft.calendarPlan;
      delete draft.calendarKey;
      draft.currentStep = 5;
      saveData();
    });
    await openBalanced();
    await page.locator("#suggestHybridCalendar").click();
    assert.match(await page.locator(".hybrid-calendar-days").innerText(), /Calendar Custom Lift/i, "old builder drafts retain copied workouts when scheduled");
    await page.locator('[data-calendar-picker="plan"]').click();
    page.once("dialog", dialog => dialog.accept());
    await action("quick").click();
    const imported = await readDraft();
    assert.ok(imported.strengthWorkoutSnapshots.length >= 3 && imported.strengthWorkoutSnapshots.every(workout => workout.hybridSource.type === "quick-start"));
    assert.equal(await page.locator("#hybridBuilderNext").isDisabled(), true, "imported lifts must be placed before review");
    await page.locator('.hybrid-calendar-controls [data-calendar-panel="schedule"]').click();
    await setting("twoADayPreference").selectOption("yes");
    await page.locator("#suggestHybridCalendar").click();
    assert.ok(await page.locator('.hybrid-calendar-day[data-kind="both"]').count(), await page.locator("#hybridCalendarError").textContent());
    assert.deepEqual(errors, []);
    console.log("Hybrid Calendar browser checks passed: run settings, capacity, slot edits, Quick Start import, combined days, draft migration, review, and offline reload at 320 px.");
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
