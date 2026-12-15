/** D-412 slice 3 (the owner, 2026-12-01: "enrolled sender only for now") — a messenger turn whose message came from
 *  the connection's enrolled owner: the sender D-238 bound to the connection (`expected_sender`), as
 *  `MessengerTurnInput.owner_verified` says (D-408 slice 7). A messenger turn is aliased since D-412 slice 2, so what a
 *  lookup finds reaches its model; the owner ruled that the lookups (their pursuits, the situation lookup, the contact
 *  lookup) go only to such a message. In a group conversation, or on a connection that bound no owner, the sender may
 *  not be the owner.
 *
 *  The turn marks its state before `runStream`, whose prompt hooks run the lookups, and the lookups read the mark. */

const MESSENGER_OWNER_VERIFIED_STATE_KEY = 'd-412:messenger_owner_verified';

/** Mark a messenger turn's state: its message came from the connection's enrolled owner. */
export const markMessengerOwnerVerified = (state: Map<string, unknown>): void => {
  state.set(MESSENGER_OWNER_VERIFIED_STATE_KEY, true);
};

/** Whether a turn's state carries the mark. */
export const isMessengerOwnerVerified = (state: ReadonlyMap<string, unknown> | undefined): boolean =>
  state?.get(MESSENGER_OWNER_VERIFIED_STATE_KEY) === true;
