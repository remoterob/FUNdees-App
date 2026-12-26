// netlify/functions/_sc-status.js
//
// Spear & Cook — is the competition over? It is once the results have been
// revealed and registration, catch logging and judging are all closed (the
// four switches in Admin → Competition Controls). Re-opening any of them, or
// hiding the results, brings the competition back.
//
// Keep in step with compFinished() in spear-and-cook.html.

const FINISH_COLUMNS = 'registration_open, spearing_open, judging_open, cook_results_visible';

function compFinished(comp) {
  return !!comp && comp.cook_results_visible === true
    && !comp.registration_open && !comp.spearing_open && !comp.judging_open;
}

module.exports = { compFinished, FINISH_COLUMNS };
