/**
 * EXPLORE_RECOVERY_ENABLED (default off): how an explore run copes when it gets stuck. On: a plain-div pop-up is read as the screen's
 * dialog and closed before a click it covers; a stuck or failed item backtracks to a known screen and the walk goes on; the person is
 * asked when the run cannot get back, after three errors in a row, and about whatever is still stuck at the end. Off: exactly the
 * earlier behaviour (only real dialog markup is a dialog, no cover clearing, three stuck items in a row end the walk as
 * `stuck_repeatedly`, nobody is asked).
 */
export const exploreRecoveryEnabled = () => process.env.EXPLORE_RECOVERY_ENABLED === "true";
