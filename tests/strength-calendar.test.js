let chromium;
try { ({ chromium } = require("playwright")); }
catch { console.log("SKIP Strength calendar browser test: Playwright is not on this Node.js module path."); process.exit(0); }
const assert = require("node:assert/strict");
const url = process.env.FLEEMAN_TEST_URL || "http://127.0.0.1:8821/";

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_BROWSER_PATH || undefined });
  try {
    const context = await browser.newContext({ viewport:{width:398,height:844} });
    const page = await context.newPage();
    page.setDefaultTimeout(6500);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const q = selector => page.locator(selector);
    const day = index => q('[data-strength-day="' + index + '"]');
    const mode = value => q('[data-strength-mode="' + value + '"]');
    const home = () => q('[data-dock-view="homeView"]').click();
    const build = async () => {
      await q('[data-dock-view="programsView"]').click();
      await q('[data-build-mode="strength"]').click();
    };
    const dialog = q("#mesocycleDialog");
    const name = "Calendar Strength Test";
    await page.goto(url, {waitUntil:"domcontentloaded"});
    if (await q("#dismissOnboardingButton").isVisible()) await q("#dismissOnboardingButton").click();
    await page.waitForFunction(() => new URL(navigator.serviceWorker.controller?.scriptURL || location.href).searchParams.has("v"));
    await build();
    await q("#buildCustomMesoButton").click();
    assert.equal(await q(".strength-calendar-tile").count(),7);
    assert.match(await q("#strengthCalendarCounts").innerText(), /4 lifts · 3 rest/);
    assert.equal(await q("#mesocycleStepIndicator").isVisible(),false);
    await q("#closeMesocycleButton").click();
    assert.equal(await page.evaluate(() => data.mesocycles.drafts.length),0,"opening and closing an untouched calendar does not create a draft");
    await q("#buildCustomMesoButton").click();

    await page.setViewportSize({width:1280,height:900});
    const originalDays = await page.evaluate(() => structuredClone(mesoBuilder.schedule));
    const centre = async locator => {
      const box = await locator.boundingBox();
      return { x:box.x + box.width / 2, y:box.y + box.height / 2 };
    };
    async function drag(from,to,kind,{cancel = false, outside = false} = {}) {
      await day(from).scrollIntoViewIfNeeded();
      await day(to).scrollIntoViewIfNeeded();
      const start = await centre(day(from)), end = await centre(day(to));
      await page.mouse.move(start.x,start.y);
      await page.mouse.down();
      await page.mouse.move(end.x,end.y,{steps:8});
      assert.equal(await day(to).getAttribute("data-strength-drop"),kind,"hover highlights a valid drop");
      if (cancel) await page.keyboard.press("Escape");
      if (outside) {
        const elsewhere = await centre(q("#mesocycleDialogTitle"));
        await page.mouse.move(elsewhere.x,elsewhere.y,{steps:5});
      }
      await page.mouse.up();
      assert.equal(await q("[data-strength-drop], .is-strength-dragging").count(),0);
    }
    await drag(5,3,"move");
    assert.equal(await day(5).getAttribute("data-kind"),"rest");
    assert.match(await day(3).innerText(), /Glutes and Quads/);
    assert.equal(await day(3).getAttribute("aria-pressed"),"true");
    const savedPlacement = await page.evaluate(() => JSON.parse(localStorage.getItem(STORAGE_KEY)).mesocycles.drafts[0].schedule.find(slot => slot.dayIndex === 3).workout);
    assert.deepEqual(savedPlacement,originalDays.find(slot => slot.dayIndex === 5).workout,"drop autosaves the entire workout at the new position");
    await drag(3,5,"move");
    await drag(5,1,"swap");
    assert.match(await day(1).innerText(), /Glutes and Quads/);
    assert.match(await day(5).innerText(), /Chest and Back/);
    await drag(1,5,"swap");
    await drag(5,3,"move",{cancel:true});
    await drag(5,3,"move",{outside:true});
    assert.deepEqual(await page.evaluate(() => mesoBuilder.schedule),originalDays,"cancelled drags do not change the plan");
    await day(1).click();
    assert.equal(await day(1).getAttribute("aria-pressed"),"true","ordinary day selection still works");

    for (const width of [320,360,390,430,768,1280]) {
      await page.setViewportSize({width,height:844});
      const bad = await dialog.evaluate(root => [...root.querySelectorAll(".strength-calendar-setup,.strength-calendar-board,.strength-calendar-grid,.strength-calendar-tile,.strength-calendar-day-panel")]
        .filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.className));
      assert.deepEqual(bad,[], "width " + width);
    }
    await page.setViewportSize({width:398,height:844});
    await q("#strengthReviewDraft").click();
    assert.ok(await q("#mesoName").isVisible(), "Block settings open automatically on missing name");
    assert.equal(await q("#mesoName").getAttribute("aria-invalid"), "true");
    await q("#mesoName").fill(name);
    assert.equal(await q("#mesoName").getAttribute("aria-invalid"), null);

    await day(3).click();
    assert.match(await q("#strengthDayTitle").innerText(), /rest day/i);
    await q("#strengthAddDay").click();
    await q(".strength-workout-name").fill("Wednesday Custom");
    await q("#strengthReviewDraft").click();
    assert.equal(await day(3).getAttribute("aria-invalid"), "true");
    assert.match(await q(".validation-summary").innerText(), /at least one exercise to Wednesday/);
    const libraryBefore = await page.evaluate(() => structuredClone(data.workouts.find(workout => workout.id === "push-a")));
    await q(".meso-saved-workout-trigger").click();
    await q("#mesoSavedWorkoutPicker .saved-workout-picker-item").filter({hasText:libraryBefore.name}).getByRole("button",{name:"Use workout"}).click();
    await q("#mesoSavedWorkoutPicker").waitFor({state:"hidden"});
    await q(".strength-workout-name").fill("Wednesday Custom");
    await q(".day-notes").fill("Use slow eccentrics");
    const first = q(".exercise-meso-card").first();
    await first.locator('[data-field="sets"]').fill("4");
    await first.locator('[data-field="minReps"]').fill("9");
    await first.locator('[data-field="maxReps"]').fill("12");
    await first.locator('[data-field="targetRir"]').fill("2");
    await first.locator('[data-field="rest"]').fill("125");
    await first.locator('[data-field="startWeight"]').fill("85");
    await first.locator(".down").click();
    const customBefore = await page.evaluate(() => structuredClone(mesoBuilder.schedule.find(slot => slot.dayIndex === 3)));
    assert.equal(customBefore.workout.exercises[1].sets,4,"exercise reorder retains its prescription");
    assert.equal(customBefore.workout.exercises[1].rest,125);
    assert.equal(customBefore.workout.exercises[1].startWeight,85);
    assert.deepEqual(await page.evaluate(() => data.workouts.find(workout => workout.id === "push-a")),libraryBefore,"saved workout did not change");
    await q("#strengthMoveTo").selectOption("6");
    await q("#strengthMoveDay").click();
    assert.equal(await day(3).getAttribute("data-kind"),"rest");
    assert.match(await day(6).innerText(), /Wednesday Custom/);
    await q("#strengthMakeRest").click();
    assert.equal(await day(6).getAttribute("data-kind"),"rest");
    await q("#strengthAddDay").click();
    assert.match(await day(6).innerText(), /Wednesday Custom/,"going back to a training day restores its workout");

    await mode("rolling").click();
    await q("#strengthCycleLength").selectOption("10");
    assert.equal(await q(".strength-calendar-tile").count(),10);
    await day(9).click();
    await q("#strengthRestTitle").fill("Off feet");
    await q("#strengthRestNotes").fill("Walk if desired");
    await q("#rollingNormalCycles").selectOption("3");
    await mode("weekly").click();
    assert.match(await day(6).innerText(), /Wednesday Custom/);
    await mode("rolling").click();
    assert.match(await day(9).innerText(), /Off feet/);
    await q("#mesoDraft").click();
    await q("#closeMesocycleButton").click();

    await context.setOffline(true);
    await page.reload({waitUntil:"domcontentloaded"});
    await build();
    await q("#draftMesocycles .mesocycle-card").filter({hasText:name}).locator(".open").click();
    assert.equal(await q(".strength-calendar-tile").count(),10,"offline reload restores rolling layout");
    assert.match(await day(9).innerText(), /Off feet/);
    await mode("weekly").click();
    assert.match(await day(6).innerText(), /Wednesday Custom/,"offline reload also retains alternate layout");
    await q('[data-strength-date="today"]').click();
    const today = await page.evaluate(() => new Date().getDay());
    if (today !== 6) {
      await day(6).click();
      await q("#strengthMoveTo").selectOption(String(today));
      await q("#strengthMoveDay").click();
    }
    await q("#strengthReviewDraft").click();
    const reviewError = await q(".validation-summary").count() ? await q(".validation-summary").innerText() : "";
    assert.ok(await q("#mesoStart").isVisible(), "complete calendar can be reviewed and started: " + reviewError);
    await q("#mesoStart").click();
    assert.equal(await dialog.isVisible(), false);
    const activated = await page.evaluate(() => structuredClone(data.mesocycles.active));
    assert.equal(activated.name,name);
    assert.equal(activated.scheduleType,"weekly");
    assert.equal(activated.calendarDraft,undefined,"layout scratch data is absent from the active plan");
    assert.equal(activated.includeDeload,true);
    assert.equal(activated.schedule.find(slot => slot.dayIndex === today).workout.name,"Wednesday Custom");
    await home();
    assert.match(await q("#todayWorkoutName, #todayWorkoutSummary").allTextContents().then(parts => parts.join(" ")), /Wednesday Custom/i);
    assert.match(await q("#startWorkoutButton").innerText(), /Start workout/i);

    await build();
    await q("#editFutureMeso").click();
    assert.equal(await q(".strength-calendar-setup").count(),0,"active plan edits retain the existing editor");
    await q("#closeMesocycleButton").click();
    assert.deepEqual(await page.evaluate(() => structuredClone(data.mesocycles.active)),activated);

    const oldWorkout = await page.evaluate(() => {
      data.mesocycles.active = null; // Isolated test data: clear the weekly fixture before activating the rolling fixture.
      const old = mesocycleFromProgramTemplate(PREMADE_PROGRAM_TEMPLATES[1]);
      old.name = "Legacy Strength Draft";
      old.builderVersion = 2; old.builderStep = 4;
      old.schedule[0].workout.name = "Imported Upper Body";
      old.schedule[0].workout.exercises[0].rest = 157;
      data.mesocycles.drafts.unshift(old);
      saveData();
      return structuredClone(old.schedule[0].workout);
    });
    await q("#draftMesocycles .mesocycle-card").filter({hasText:"Legacy Strength Draft"}).locator(".open").click();
    assert.match(await day(1).innerText(), /Imported Upper Body/);
    assert.deepEqual(await page.evaluate(() => structuredClone(mesoBuilder.schedule[0].workout)),oldWorkout,"existing draft exercises and prescriptions are preserved");
    await mode("rolling").click();
    await q("#strengthStartingSplit").selectOption("ppl");
    page.once("dialog", popup => popup.accept());
    await q("#strengthFillCalendar").click();
    assert.match(await q("#strengthCalendarCounts").innerText(), /3 lifts · 5 rest/);
    assert.match(await day(2).innerText(), /Back and Biceps/);
    await q("#strengthCycleLength").selectOption("4");
    assert.equal(await q("#strengthCycleLength").inputValue(),"8","shortening a cycle cannot remove a training day");
    assert.match(await q("#strengthCalendarMessage").innerText(), /Move workouts out/);
    await q("#strengthCycleLength").selectOption("6");
    await q("#strengthReviewDraft").click();
    assert.equal(await q(".strength-calendar-review .strength-calendar-tile").count(),6);
    const oldLibrarySize = await page.evaluate(() => data.workouts.length);
    await q("#mesoStart").click();
    const rollingActive = await page.evaluate(() => structuredClone(data.mesocycles.active));
    assert.equal(rollingActive.scheduleType,"rolling");
    assert.equal(rollingActive.cycleLength,6);
    assert.equal(rollingActive.schedule.filter(slot => slot.dayType === "rest").length,3);
    assert.equal(await page.evaluate(() => data.workouts.length),oldLibrarySize + 3,"rest slots don’t create empty workouts in the library");
    await home();
    assert.match(await q("#startWorkoutButton").innerText(),/start workout/i);

    const phone = await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    try {
      const touch = await phone.newPage();
      touch.on("pageerror", error => errors.push(error.message));
      await touch.goto(url,{waitUntil:"domcontentloaded"});
      if (await touch.locator("#dismissOnboardingButton").isVisible()) await touch.locator("#dismissOnboardingButton").tap();
      await touch.locator('[data-dock-view="programsView"]').tap();
      await touch.locator("#buildCustomMesoButton").tap();
      await touch.locator('[data-strength-mode="rolling"]').tap();
      const from = touch.locator('[data-strength-day="1"] .strength-drag-grip'), to = touch.locator('[data-strength-day="2"]');
      const title = await touch.locator('[data-strength-day="1"] strong').innerText();
      assert.equal(await from.isVisible(),true);
      assert.equal(await from.evaluate(element => getComputedStyle(element).touchAction),"none");
      await from.scrollIntoViewIfNeeded();
      await to.scrollIntoViewIfNeeded();
      const start = await centre(from), end = await centre(to);
      const pointer = await phone.newCDPSession(touch);
      await pointer.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[start]});
      for (let step=1;step<=6;step++) await pointer.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{
        x:start.x + step*(end.x-start.x)/6,y:start.y + step*(end.y-start.y)/6
      }]});
      assert.equal(await to.getAttribute("data-strength-drop"),"move");
      await pointer.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
      assert.equal(await to.locator("strong").innerText(),title);
      assert.equal(await touch.locator('[data-strength-day="1"]').getAttribute("data-kind"),"rest");
      assert.equal(await to.getAttribute("aria-pressed"),"true");
    } finally { await phone.close(); }

    assert.deepEqual(errors,[]);
    console.log("Strength calendar browser test passed: mouse drag, touch drag, swaps, cancellation, weekly and rolling activation, workout editing, draft recovery, and mobile fit.");
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
