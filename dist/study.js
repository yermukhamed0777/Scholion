import { createStudyPlan, getTrack, sampleQuestions, tracks } from './learning.js';
import { buildSpans, highlightSegments, normalizeSpan } from './source-spans.js';
import { escapeHtml, icon } from './ui.js';

const uploadLimit = 256 * 1024;
const sourceTitleLimit = 200;
const sourcePagesLimit = 60;
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
let practiceSession;

const entryUrl = (id) => `#/workspace/${encodeURIComponent(id)}`;
const practiceUrl = (id) => `#/practice/${encodeURIComponent(id)}`;

function heading(label, title, description, actions = '') {
  return `<header class="view-heading study-heading">
    <div>
      <p class="eyebrow">${label}</p>
      <h1>${title}</h1>
      <p class="muted">${description}</p>
    </div>
    ${actions}
  </header>`;
}

function progressBar(value, maximum, label) {
  return `<progress class="study-progress" value="${value}" max="${maximum}" aria-label="${label}"></progress>`;
}

function workspacePage(entries, entryId, goal) {
  if (entryId) {
    const entry = entries.find(({ id }) => id === entryId);
    if (entry) return studyPlanPage(entry);
    return `${heading('GrinderAI', 'Study plan unavailable', 'Study plans are saved in the browser that created them.')}
      <a class="button button-primary" href="#/workspace">Open study workspace</a>`;
  }

  const recentPlans = entries.length ? `<ul class="study-list">${entries.map((entry) => {
    const completed = entry.tasks.filter((task) => task.done).length;
    return `<li>
      <a class="study-list-link" href="${entryUrl(entry.id)}">
        <span class="study-icon">${icon('list-checks', 18)}</span>
        <span><strong>${escapeHtml(entry.title)}</strong><small>${completed} of ${entry.tasks.length} tasks complete</small></span>
      </a>
    </li>`;
  }).join('')}</ul>` : `<p class="muted">Your study plans will appear here as you create them.</p>`;

  return `${heading('Study workspace', 'GrinderAI', 'Start with a topic, your notes, or a text file and turn it into a study plan.')}
    <div class="study-split">
      <section class="panel study-main">
        <h2 class="section-title">Create a study plan</h2>
        <form class="study-form" data-study-form="workspace">
          <label class="study-field">What are you learning?
            <input name="title" type="text" maxlength="100" value="${escapeHtml((goal || '').slice(0, 100))}" placeholder="e.g. Understand how compound interest works" aria-describedby="study-goal-hint study-form-error">
            <small id="study-goal-hint" class="muted">Enter a topic or attach a file below.</small>
          </label>
          <label class="study-field">Notes <span class="muted">(optional)</span>
            <textarea name="notes" rows="5" maxlength="12000" placeholder="Paste a lecture excerpt or describe what you want to practice."></textarea>
          </label>
          <label class="study-field">Study materials <span class="muted">(optional)</span>
            <input id="study-sources" name="sources" type="file" accept=".txt,.md,text/plain,text/markdown" multiple aria-describedby="study-file-hint study-form-error">
            <small id="study-file-hint" class="muted">Plain text or Markdown, up to 256 KB total.</small>
          </label>
          <div id="source-meta" class="source-meta" hidden></div>
          <p class="study-error" id="study-form-error" role="alert" hidden></p>
          <div class="study-form-footer">
            <button class="button button-primary" type="submit">${icon('sparkles', 18)} Create plan</button>
            <small class="muted">Attach a source to generate an explanation and question with GrinderAI.</small>
          </div>
        </form>
      </section>
      <aside class="panel study-aside" aria-labelledby="recent-plan-heading">
        <h2 class="section-title" id="recent-plan-heading">Your study plans</h2>
        ${recentPlans}
      </aside>
    </div>`;
}

function sourceTextHtml(source, span) {
  return highlightSegments(source.text, span)
    .map(part => part.mark
      ? `<mark class="study-citation-highlight">${escapeHtml(part.text)}</mark>`
      : escapeHtml(part.text))
    .join('');
}

function sourcePreview(source, span) {
  const title = escapeHtml(source.title || source.name);
  const pages = source.pages ? ` (${escapeHtml(source.pages)})` : '';
  return `<details class="study-source" id="source-${escapeHtml(source.id)}">
    <summary class="study-citation">${icon('file-text', 18)} <span>${title}${pages}</span></summary>
    <pre>${sourceTextHtml(source, span)}</pre>
  </details>`;
}

export function handleStudySourceChange(input) {
  const metadata = input.form?.querySelector('#source-meta');
  if (!metadata) return;
  const files = Array.from(input.files);
  metadata.hidden = files.length === 0;
  metadata.innerHTML = files.map((file, index) => `
    <fieldset class="source-item">
      <legend>${escapeHtml(file.name)}</legend>
      <label class="study-field">
        <span>Source title</span>
        <input name="source-title-${index}" type="text" maxlength="${sourceTitleLimit}" value="${escapeHtml(file.name.slice(0, sourceTitleLimit))}">
      </label>
      <label class="study-field">
        <span>Pages (optional)</span>
        <input name="source-pages-${index}" type="text" maxlength="${sourcePagesLimit}" placeholder="e.g. 25–28">
      </label>
    </fieldset>`).join('');
}

function sourceCitation(source, span) {
  if (!source) return '';
  const label = source.pages ? `${source.title || source.name}, pp. ${source.pages}` : source.title || source.name;
  // A model quote wins; otherwise fall back to the first span captured when
  // the file was imported so a citation still lands on a real passage.
  const anchor = normalizeSpan(span, source.text.length)
    || normalizeSpan(Array.isArray(source.spans) ? source.spans[0] : null, source.text.length);
  const valid = anchor;
  const offsets = valid ? ` data-span-start="${valid.start}" data-span-end="${valid.end}"` : '';
  return `<button class="study-text-link study-citation-link" type="button"
    data-action="open-study-source" data-source-id="${escapeHtml(source.id)}"${offsets}>${icon('file-text', 16)} <span>${escapeHtml(label)}</span></button>`;
}

function choiceFields(question, name, answer) {
  return `<fieldset class="study-choices" ${answer ? 'disabled' : ''}>
    <legend>${escapeHtml(question.prompt)}</legend>
    ${question.choices.map((choice, index) => {
      const correct = answer && index === question.correctIndex;
      const selected = answer?.choiceIndex === index;
      return `<label class="study-choice ${correct ? 'study-choice-correct' : selected ? 'study-choice-review' : ''}">
        <input type="radio" name="${name}" value="${index}" required ${selected ? 'checked' : ''}>
        <span class="study-choice-text">${escapeHtml(choice)}</span>
        ${correct ? '<small>Correct answer</small>' : selected ? '<small>Your answer</small>' : ''}
      </label>`;
    }).join('')}
  </fieldset>`;
}

function drillQuestion(question, index, answer, source) {
  const citation = sourceCitation(source, question.span);
  return `<section class="generated-question" aria-labelledby="generated-question-${index}">
    <h4 id="generated-question-${index}">Question ${index + 1}</h4>
    ${choiceFields(question, `choice-${index}`, answer)}
    ${answer ? `<div class="generated-question-feedback study-feedback ${answer.correct ? 'study-feedback-correct' : 'study-feedback-review'}" tabindex="-1">
      <strong>Question ${index + 1}: ${answer.correct ? 'Correct' : 'Incorrect'}</strong>
      <p>${escapeHtml(question.rationale)}</p>
      ${citation}
    </div>` : ''}
  </section>`;
}

function generatedMaterial(entry) {
  const result = entry.generatedStudy;
  if (!result) return '';
  const questions = Array.isArray(result.questions) && result.questions.length ? result.questions : [result.question];
  const source = entry.sources.find(({ id }) => id === result.sourceId);
  const citation = sourceCitation(source, result.span);
  const heading = `<h3 id="generated-material-heading" tabindex="-1">Generated explanation</h3>
    <p>${escapeHtml(result.explanation)}</p>
    ${citation}`;

  // One-question results keep the original mark-up and grading path so older
  // saved plans and their regression tests stay readable.
  if (questions.length === 1) {
    const { answer } = result;
    const question = questions[0];
    return `<section class="generated-material" aria-labelledby="generated-material-heading">
      ${heading}
      <form class="study-form" data-study-form="generated-quiz"
        data-entry-id="${escapeHtml(entry.id)}" data-generation-id="${escapeHtml(result.id)}">
        ${choiceFields(question, 'choice', answer)}
        ${answer ? `<div class="generated-question-feedback study-feedback ${answer.correct ? 'study-feedback-correct' : 'study-feedback-review'}" tabindex="-1">
          <strong>${answer.correct ? 'Correct' : 'Incorrect'}</strong>
          <p>${escapeHtml(question.rationale)}</p>
          ${sourceCitation(source, question.span ?? result.span)}
        </div>` : '<div class="study-form-footer"><button class="button button-primary" type="submit">Check answer</button></div>'}
      </form>
    </section>`;
  }

  const answers = Array.isArray(result.answers) ? result.answers : [];
  return `<section class="generated-material" aria-labelledby="generated-material-heading">
    ${heading}
    <form class="study-form" data-study-form="generated-drill"
      data-entry-id="${escapeHtml(entry.id)}" data-generation-id="${escapeHtml(result.id)}">
      ${questions.map((question, index) => drillQuestion(question, index, answers[index], source)).join('')}
      ${answers.length < questions.length ? '<div class="study-form-footer"><button class="button button-primary" type="submit">Check all answers</button></div>' : ''}
    </form>
  </section>`;
}

function studyPlanPage(entry) {
  const completed = entry.tasks.filter((task) => task.done).length;
  const createdDate = dateFormat.format(new Date(entry.createdAt));
  return `${heading('Study plan', escapeHtml(entry.title), `Created ${escapeHtml(createdDate)}`, '<a class="button button-secondary" href="#/workspace">New study plan</a>')}
    <div class="study-split">
      <section class="panel study-main" aria-labelledby="tasks-heading">
        <div class="study-panel-header">
          <h2 class="section-title" id="tasks-heading">Tasks</h2>
          <span class="muted">${completed} of ${entry.tasks.length} complete</span>
        </div>
        ${progressBar(completed, entry.tasks.length, 'Study tasks completed')}
        <ul class="study-task-list">
          ${entry.tasks.map((task) => `<li><label class="study-task">
            <input type="checkbox" id="task-${escapeHtml(task.id)}" data-action="toggle-study-task"
              data-entry-id="${escapeHtml(entry.id)}" data-task-id="${escapeHtml(task.id)}" ${task.done ? 'checked' : ''}>
            <span>${escapeHtml(task.title)}</span>
          </label></li>`).join('')}
        </ul>
      </section>
      <aside class="panel study-aside" aria-labelledby="plan-materials-heading">
        <h2 class="section-title" id="plan-materials-heading">Study materials</h2>
        <div class="desk-rail-label"><span>Margin · source desk</span><span>Click a citation to verify</span></div>
        ${entry.notes ? `<div class="study-note"><h3>Notes</h3><p>${escapeHtml(entry.notes)}</p></div>` : ''}
        ${entry.sources.map(source => sourcePreview(source, source.id === entry.generatedStudy?.sourceId ? entry.generatedStudy.span : undefined)).join('')}
        ${entry.notes || entry.sources.length ? '' : '<p class="muted">This plan started with a topic.</p>'}
        <a class="button button-secondary" href="#/materials">All materials</a>
        <div class="desk-rail-label"><span>Margin · GrinderAI</span><span>Always linked to a source</span></div>
        ${entry.sources.length ? `<form class="study-form" data-study-form="generate" data-entry-id="${escapeHtml(entry.id)}">
          <label class="study-field">Source for GrinderAI
            <select name="sourceId" required>${entry.sources.map(source => `<option value="${escapeHtml(source.id)}"
              ${source.id === entry.generatedStudy?.sourceId ? 'selected' : ''}>${escapeHtml(source.title || source.name)}${source.pages ? ` (${escapeHtml(source.pages)})` : ''}</option>`).join('')}</select>
          </label>
          <div class="study-form-footer">
            <button class="button button-primary" type="submit">${icon('sparkles', 18)} Generate study material</button>
          </div>
          <p class="muted" role="status" data-generation-status hidden>Generating study material…</p>
          <p class="muted" role="status" data-generation-unavailable hidden></p>
        </form>` : ''}
        ${generatedMaterial(entry)}
      </aside>
    </div>`;
}

function materialsPage(entries) {
  const materialEntries = entries.filter((entry) => entry.sources.length || entry.notes);
  return `${heading('Study library', 'Materials', 'Open the text files and notes attached to your study plans.', '<a class="button button-primary" href="#/workspace">Add study materials</a>')}
    ${materialEntries.length ? `<div class="study-material-grid">${materialEntries.map((entry) => `<section class="panel study-aside">
      <div class="study-panel-header">
        <h2 class="section-title">${escapeHtml(entry.title)}</h2>
        <a class="study-text-link" href="${entryUrl(entry.id)}">Open plan</a>
      </div>
      ${entry.notes ? `<details class="study-source"><summary>${icon('file-text', 18)} <span>Pasted notes</span></summary><pre>${escapeHtml(entry.notes)}</pre></details>` : ''}
      ${entry.sources.map(source => sourcePreview(source)).join('')}
    </section>`).join('')}</div>` : `<section class="panel study-empty">
      <span class="study-icon">${icon('folder-open', 22)}</span>
      <h2 class="section-title">No materials yet</h2>
      <p class="muted">Attach a text file or paste notes when you create a study plan.</p>
    </section>`}`;
}

function practicePicker() {
  const availableTracks = tracks.filter(({ id }) => sampleQuestions.some((question) => question.trackId === id));
  return `${heading('Question bank', 'Practice', 'Try original sample questions and check the reasoning behind each answer.')}
    <div class="study-practice-grid">${availableTracks.map((track) => {
      const count = sampleQuestions.filter((question) => question.trackId === track.id).length;
      const action = practiceSession?.trackId === track.id && practiceSession.index < count && practiceSession.answers.length
        ? 'Resume practice' : 'Start practice';
      return `<article class="panel study-practice-card">
        <span class="tag">${count} sample ${count === 1 ? 'question' : 'questions'}</span>
        <h2 class="section-title">${escapeHtml(track.name)}</h2>
        <p class="muted">${escapeHtml(track.description)}</p>
        <a class="button button-secondary" href="${practiceUrl(track.id)}">${action}</a>
      </article>`;
    }).join('')}</div>`;
}

function practiceSummary(track, questions, session) {
  const correct = session.answers.filter(({ correct }) => correct).length;
  return `${heading('Sample practice', escapeHtml(track.name), 'You reached the end of this sample set.', '<a class="button button-secondary" href="#/practice">All practice</a>')}
    <section class="panel study-quiz study-empty" id="practice-summary" tabindex="-1">
      <span class="study-icon">${icon('circle-check', 24)}</span>
      <h2 class="section-title">${correct} of ${questions.length} correct</h2>
      <p class="muted">Your answers are saved in Progress.</p>
      <div class="study-actions">
        <button type="button" class="button button-secondary" data-action="restart-practice">Try again</button>
        <a class="button button-primary" href="#/progress">View progress</a>
      </div>
    </section>`;
}

function practiceQuestion(track, questions, session) {
  const question = questions[session.index];
  const answer = session.answers[session.index];
  const feedback = answer ? `<div id="practice-feedback" class="study-feedback ${answer.correct ? 'study-feedback-correct' : 'study-feedback-review'}" tabindex="-1">
    <strong>${icon(answer.correct ? 'circle-check' : 'circle-help', 19)} ${answer.correct ? 'Correct' : 'Review this answer'}</strong>
    <p>${escapeHtml(question.explanation)}</p>
  </div>` : '';
  return `${heading('Sample practice', escapeHtml(track.name), 'Original sample questions for this preview.', '<a class="button button-secondary" href="#/practice">All practice</a>')}
    <section class="panel study-quiz" aria-labelledby="practice-question">
      <div class="study-panel-header"><span class="tag">${escapeHtml(question.topic)}</span><span class="muted">Question ${session.index + 1} of ${questions.length}</span></div>
      ${progressBar(session.answers.length, questions.length, 'Questions answered')}
      <form data-study-form="practice" data-question-id="${escapeHtml(question.id)}" class="study-form">
        <fieldset class="study-choices" ${answer ? 'disabled' : ''}>
          <legend id="practice-question" tabindex="-1">${escapeHtml(question.prompt)}</legend>
          ${question.choices.map((choice, index) => {
            const correct = answer && index === question.correctIndex;
            const selected = answer?.choiceIndex === index;
            const result = correct ? 'Correct answer' : selected ? 'Your answer' : '';
            return `<label class="study-choice ${correct ? 'study-choice-correct' : selected ? 'study-choice-review' : ''}">
              <input type="radio" name="choice" value="${index}" required ${selected ? 'checked' : ''}>
              <span class="study-choice-index" aria-hidden="true">${String.fromCharCode(65 + index)}</span>
              <span class="study-choice-text">${escapeHtml(choice)}</span>
              ${result ? `<small>${result}</small>` : ''}
            </label>`;
          }).join('')}
        </fieldset>
        ${answer ? '' : `<div>
          <button type="button" class="study-hint-button" data-action="reveal-hint"
            data-question-id="${escapeHtml(question.id)}" aria-pressed="false">Show one hint</button>
          <p class="study-hint" data-hint-for="${escapeHtml(question.id)}" hidden>${escapeHtml(question.hint || 'Review the passage and try again.')}</p>
        </div>`}
        ${feedback}
        <div class="study-form-footer">
          ${answer ? `<button class="button button-primary" type="button" data-action="next-practice-question">${session.index + 1 < questions.length ? 'Next question' : 'See results'}</button>` : '<button class="button button-primary" type="submit">Check answer</button>'}
        </div>
      </form>
    </section>`;
}

function practicePage(trackId) {
  if (!trackId) return practicePicker();

  const track = getTrack(trackId);
  const questions = sampleQuestions.filter((question) => question.trackId === trackId);
  if (!track || !questions.length) {
    return `${heading('Question bank', track ? escapeHtml(track.name) : 'Practice', 'There are no sample questions for this track yet.')}
      <a class="button button-primary" href="#/practice">Explore sample practice</a>`;
  }
  if (practiceSession?.trackId !== trackId) {
    practiceSession = { trackId, index: 0, answers: [] };
  }
  return practiceSession.index >= questions.length
    ? practiceSummary(track, questions, practiceSession)
    : practiceQuestion(track, questions, practiceSession);
}

function progressPage({ attempts, entries, savedTrackIds }) {
  const totalCorrect = attempts.filter(({ correct }) => correct).length;
  const accuracy = attempts.length ? `${Math.round(totalCorrect / attempts.length * 100)}%` : '—';
  const tasks = entries.flatMap((entry) => entry.tasks);
  const completed = tasks.filter((task) => task.done).length;
  const metrics = [
    ['circle-help', 'Answers checked', attempts.length],
    ['target', 'Practice accuracy', accuracy],
    ['list-checks', 'Completed tasks', `${completed}/${tasks.length}`],
    ['bookmark', 'Saved tracks', savedTrackIds.length],
  ];
  const attemptedTracks = tracks.filter(({ id }) => attempts.some(({ trackId }) => trackId === id));
  return `${heading('Study activity', 'Progress', 'Track your practice answers and study plan completion on this browser.')}
    <div class="study-metric-grid">${metrics.map(([symbol, label, value]) => `<section class="panel study-metric">
      <span class="study-icon">${icon(symbol, 19)}</span><strong>${value}</strong><span class="muted">${label}</span>
    </section>`).join('')}</div>
    <div class="study-split study-progress-panels">
      <section class="panel study-main" aria-labelledby="practice-progress-heading">
        <h2 class="section-title" id="practice-progress-heading">Practice by track</h2>
        ${attemptedTracks.length ? `<ul class="study-progress-list">${attemptedTracks.map((track) => {
          const trackAttempts = attempts.filter(({ trackId }) => trackId === track.id);
          const correct = trackAttempts.filter((attempt) => attempt.correct).length;
          return `<li>
            <div class="study-panel-header"><a class="study-text-link" href="${practiceUrl(track.id)}">${escapeHtml(track.name)}</a><span class="muted">${correct} of ${trackAttempts.length} correct</span></div>
            ${progressBar(correct, trackAttempts.length, `${escapeHtml(track.name)} practice accuracy`)}
          </li>`;
        }).join('')}</ul>` : '<p class="muted">Practice results will appear after you check your first answer.</p><a class="button button-secondary" href="#/practice">Try sample practice</a>'}
      </section>
      <section class="panel study-aside" aria-labelledby="goal-progress-heading">
        <h2 class="section-title" id="goal-progress-heading">Study plans</h2>
        ${entries.length ? `<ul class="study-progress-list">${entries.map((entry) => {
          const done = entry.tasks.filter((task) => task.done).length;
          const generatedAttempts = attempts.filter(({ entryId, generationId }) => entryId === entry.id && generationId);
          const generatedCorrect = generatedAttempts.filter(({ correct }) => correct).length;
          return `<li>
            <div class="study-panel-header"><a class="study-text-link" href="${entryUrl(entry.id)}">${escapeHtml(entry.title)}</a><span class="muted">${done}/${entry.tasks.length}</span></div>
            ${progressBar(done, entry.tasks.length, `${escapeHtml(entry.title)} task completion`)}
            ${generatedAttempts.length ? `<p class="muted study-generated-progress">${generatedCorrect} of ${generatedAttempts.length} generated questions correct</p>` : ''}
          </li>`;
        }).join('')}</ul>` : '<p class="muted">Create a plan to start tracking study tasks.</p><a class="button button-secondary" href="#/workspace">Create a study plan</a>'}
      </section>
    </div>`;
}

export function renderStudyPage(route, state) {
  switch (route.page) {
    case 'workspace': return workspacePage(state.entries, route.entryId, route.goal);
    case 'materials': return materialsPage(state.entries);
    case 'practice': return practicePage(route.trackId);
    case 'progress': return progressPage(state);
    default: return '';
  }
}

export function handleStudyAction(action, target, { commit, render }) {
  switch (action) {
    case 'open-study-source': {
      const source = document.getElementById(`source-${target.dataset.sourceId}`);
      if (source) {
        source.open = true;
        document.querySelectorAll('.study-source.is-cited').forEach(item => {
          if (item !== source) item.classList.remove('is-cited');
        });
        source.classList.add('is-cited');
        const pre = source.querySelector('pre');
        const start = Number(target.dataset.spanStart);
        const end = Number(target.dataset.spanEnd);
        if (pre && Number.isInteger(start) && Number.isInteger(end)) {
          pre.innerHTML = highlightSegments(pre.textContent, { start, end })
            .map(part => part.mark
              ? `<mark class="study-citation-highlight">${escapeHtml(part.text)}</mark>`
              : escapeHtml(part.text))
            .join('');
        }
        source.querySelector('summary')?.focus();
        if (typeof source.scrollIntoView === 'function') source.scrollIntoView({ block: 'nearest' });
      }
      return true;
    }
    case 'reveal-hint': {
      const hint = [...document.querySelectorAll('[data-hint-for]')]
        .find(item => item.dataset.hintFor === target.dataset.questionId);
      if (!hint) return true;
      hint.hidden = !hint.hidden;
      target.setAttribute('aria-pressed', String(!hint.hidden));
      target.textContent = hint.hidden ? 'Show one hint' : 'Hide hint';
      return true;
    }
    case 'toggle-study-task': {
      const { entryId, taskId } = target.dataset;
      const saved = commit((state) => ({
        ...state,
        entries: state.entries.map((entry) => entry.id === entryId ? {
          ...entry,
          tasks: entry.tasks.map((task) => task.id === taskId ? { ...task, done: target.checked } : task),
        } : entry),
      }));
      if (saved === false) {
        target.checked = !target.checked;
      } else {
        render();
        document.getElementById(`task-${taskId}`)?.focus();
      }
      return true;
    }
    case 'next-practice-question':
      if (practiceSession?.answers[practiceSession.index]) {
        practiceSession.index += 1;
        render();
        document.querySelector('#practice-question, #practice-summary')?.focus();
      }
      return true;
    case 'restart-practice':
      if (practiceSession) {
        practiceSession = { trackId: practiceSession.trackId, index: 0, answers: [] };
        render();
        document.getElementById('practice-question')?.focus();
      }
      return true;
    default: return false;
  }
}

function showFormError(form, message, fieldName) {
  const error = form.querySelector('#study-form-error');
  error.textContent = message;
  error.hidden = false;
  if (fieldName) {
    const field = form.elements.namedItem(fieldName);
    field.setAttribute('aria-invalid', 'true');
    field.focus();
  }
}

async function addStudyPlan(form, { commit, navigate, notify }) {
  const submitButton = form.querySelector('button[type="submit"]');
  if (submitButton.disabled) return;
  const titleField = form.elements.namedItem('title');
  const sourcesField = form.elements.namedItem('sources');
  const notes = form.elements.namedItem('notes').value.trim();
  const goal = titleField.value.trim();
  const files = Array.from(sourcesField.files);
  form.querySelector('#study-form-error').hidden = true;
  titleField.removeAttribute('aria-invalid');
  sourcesField.removeAttribute('aria-invalid');

  if (!goal && !notes && !files.length) {
    showFormError(form, 'Enter a topic, paste notes, or attach a study file.', 'title');
    return;
  }
  if (files.some((file) => !/\.(txt|md)$/i.test(file.name))) {
    showFormError(form, 'Choose plain text (.txt) or Markdown (.md) files.', 'sources');
    return;
  }
  if (files.reduce((bytes, file) => bytes + file.size, 0) > uploadLimit) {
    showFormError(form, 'Choose files totaling 256 KB or less.', 'sources');
    return;
  }

  submitButton.disabled = true;
  try {
    const sources = await Promise.all(files.map(async (file, index) => {
      const title = form.elements.namedItem(`source-title-${index}`)?.value.trim().slice(0, sourceTitleLimit);
      const pages = form.elements.namedItem(`source-pages-${index}`)?.value.trim().slice(0, sourcePagesLimit);
      const text = (await file.text()).trim();
      return {
        id: crypto.randomUUID(),
        name: file.name,
        title: title || file.name,
        text,
        // Offsets are captured at ingestion, never inferred from a filename.
        spans: buildSpans(text),
        ...(pages ? { pages } : {}),
      };
    }));
    if (sources.some(({ text }) => !text || text.includes('\0'))) {
      submitButton.disabled = false;
      showFormError(form, 'Choose files that contain readable text.', 'sources');
      return;
    }
    const fingerprints = sources.map(({ text }) => text.replace(/\s+/g, ' ').trim().toLowerCase());
    if (new Set(fingerprints).size !== fingerprints.length) {
      submitButton.disabled = false;
      showFormError(form, 'Duplicate material detected. Attach each passage only once.', 'sources');
      return;
    }
    if (!form.isConnected) return;
    const title = goal || files[0]?.name.replace(/\.(txt|md)$/i, '').slice(0, 100) || 'Study notes';
    const sourceText = [notes, ...sources.map(({ text }) => text)].filter(Boolean).join('\n\n');
    const entry = {
      id: crypto.randomUUID(), title, notes, sources,
      tasks: createStudyPlan(title, sourceText).map((taskTitle) => ({ id: crypto.randomUUID(), title: taskTitle, done: false })),
      createdAt: new Date().toISOString(),
    };
    const saved = commit((state) => ({ ...state, entries: [entry, ...state.entries] }));
    if (saved === false) {
      showFormError(form, 'Your browser could not save this study plan. Try using a smaller file or freeing up browser storage.');
      return;
    }
    navigate(`/workspace/${entry.id}`);
    notify?.('Study plan created.');
  } catch {
    showFormError(form, 'The study plan could not be created. Check your study files and try again.');
  } finally {
    submitButton.disabled = false;
  }
}

function checkPracticeAnswer(form, { route, commit, render }) {
  if (!practiceSession || practiceSession.trackId !== route.trackId || practiceSession.answers[practiceSession.index]) return;

  const question = sampleQuestions.filter(({ trackId }) => trackId === route.trackId)[practiceSession.index];
  if (!question || question.id !== form.dataset.questionId) return;
  const choiceValue = new FormData(form).get('choice');
  if (choiceValue === null) return;
  const choiceIndex = Number(choiceValue);
  if (!Number.isInteger(choiceIndex) || choiceIndex < 0 || choiceIndex >= question.choices.length) return;

  const answer = {
    questionId: question.id, trackId: question.trackId, choiceIndex,
    correct: choiceIndex === question.correctIndex,
    createdAt: new Date().toISOString(),
  };
  if (commit((state) => ({ ...state, attempts: [...state.attempts, answer] })) === false) return;
  practiceSession.answers.push(answer);
  render();
  document.getElementById('practice-feedback')?.focus();
}

function checkGeneratedAnswer(form, { commit, render }) {
  const { entryId, generationId } = form.dataset;
  const choice = new FormData(form).get('choice');
  if (choice === null) return;
  const choiceIndex = Number(choice);
  let graded = false;
  const saved = commit((state) => {
    const entry = state.entries.find(({ id }) => id === entryId);
    const result = entry?.generatedStudy;
    if (!result || result.id !== generationId || result.answer || !Number.isInteger(choiceIndex) ||
        choiceIndex < 0 || choiceIndex >= result.question.choices.length) return state;

    const answer = { choiceIndex, correct: choiceIndex === result.question.correctIndex };
    graded = true;
    return {
      ...state,
      entries: state.entries.map((item) => item === entry ? { ...entry, generatedStudy: { ...result, answer } } : item),
      attempts: [...state.attempts, {
        ...answer,
        questionId: generationId,
        entryId,
        generationId,
        createdAt: new Date().toISOString(),
      }],
    };
  });
  if (graded && saved !== false) {
    render();
    document.querySelector('.generated-question-feedback')?.focus();
  }
}

function checkGeneratedDrill(form, { commit, render }) {
  const { entryId, generationId } = form.dataset;
  const data = new FormData(form);
  let graded = false;
  const saved = commit((state) => {
    const entry = state.entries.find(({ id }) => id === entryId);
    const result = entry?.generatedStudy;
    if (!result || result.id !== generationId || result.answers || !Array.isArray(result.questions)) return state;

    const answers = result.questions.map((question, index) => {
      const value = data.get(`choice-${index}`);
      if (value === null) return null;
      const choiceIndex = Number(value);
      if (!Number.isInteger(choiceIndex) || choiceIndex < 0 || choiceIndex >= question.choices.length) return null;
      return {
        questionId: `${generationId}-${index}`,
        choiceIndex,
        correct: choiceIndex === question.correctIndex,
      };
    });
    if (answers.some((answer) => !answer)) return state;

    graded = true;
    const attempts = answers.map((answer, index) => ({
      ...answer,
      entryId,
      generationId,
      questionId: result.questions[index].id || `${generationId}-${index}`,
      createdAt: new Date().toISOString(),
    }));
    return {
      ...state,
      entries: state.entries.map((item) => item === entry
        ? { ...entry, generatedStudy: { ...result, answers } }
        : item),
      attempts: [...state.attempts, ...attempts],
    };
  });
  if (graded && saved !== false) {
    render();
    document.querySelector('.generated-question-feedback')?.focus();
  }
}

export async function handleStudySubmit(form, context) {
  switch (form.dataset.studyForm) {
    case 'workspace': await addStudyPlan(form, context); return true;
    case 'practice': checkPracticeAnswer(form, context); return true;
    case 'generated-quiz': checkGeneratedAnswer(form, context); return true;
    case 'generated-drill': checkGeneratedDrill(form, context); return true;
    default: return false;
  }
}
export { sourcePreview };
