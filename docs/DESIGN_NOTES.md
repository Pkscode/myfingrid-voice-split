# Voice Split interface

The owner requested the existing myFinGrid visual language, glass surfaces and a simpler Splitwise-like flow on 27 November 2026.

## Direction

Use moss #284B32, ink #202A20, muted #5C685B, paper #F5F8F2, mist #DCE7D8 and champagne #D7C392. Georgia provides display character; system sans handles everyday content. Money uses tabular numerals. No fonts or app assets are fetched externally.

A compact group list leads to one expense list with balances. Add expense is the only primary action. The composer opens in a native dialog; sample rows reveal the exact shares on demand. There are no repeated export, balance-query, reset or readback controls on the main screen.

The signature treatment is layered moss glass: a frosted header and dialog, translucent panels, white edges and a restrained gold accent. Readable text takes priority over transparency. Reduced-transparency and forced-color fallbacks are included.

Motion follows restraint first, then subtle polish. Pointer-opened dialogs enter over 180 ms with an 8 px movement. Closing is instant; group changes and keyboard opening are instant. Reduced motion disables the entry effect. No looping motion or motion dependencies are included.

## Scope

Phase 5 refines the working multilingual local ledger. Typed/voice entry, identity clarification, exact preview, explicit save, correction, export and recovery retain their existing behavior. Real-device microphone accuracy remains unverified; no account/invite screen is implied by persona selection.

## Provenance

The implementation is independently written. Existing myFinGrid styling was inspected as a visual reference; private components, CSS implementation, fixtures, schema and history were not copied. The earlier text placeholder was replaced, at the owner’s request, by the actual Forward Leaf mark and favicon. These are retained in `public/assets/brand/` with provenance. All samples are fictional.

Splitwise reference: [How do I use Splitwise](https://kb.splitwise.com/getting-started/how-do-i-use-splitwise) and [Ways to split an expense](https://kb.splitwise.com/balances-and-expenses/what-are-different-ways-i-can-split-an-expense), consulted 27 November 2026. Only the simple group/expense interaction pattern informed this UI. Additional split modes remain outside v1.

The owner also requested System Design and Design Report documents. Those were produced from the provided document templates as separate local deliverables; retained template files and imagery are not included in this source repository.

## Phone navigation revision

The owner supplied Splitwise phone screenshots as visual references. The phone home now uses a vertical group directory with each group’s balance, followed by group details on demand. A floating Add expense action sits above frosted bottom navigation for Groups, Activity and About. Activity shows fictional expenses with their group and calendar date, without invented notifications or timestamps. There is no account or friend-invite screen because this prototype has no authentication or shared service.

The actual myFinGrid logo and favicon are the only owner-authorized brand assets imported. Screenshot contact information, avatars and expense data are neither copied nor committed. Mobile layout reserves space for floating controls and device safe areas; dialogs use a bottom sheet layout on phones.

## Phase 5 refinement

The same Groups/Activity/About navigation is reachable in both layouts. Desktop uses an inline segmented navigation and persistent group sidebar; phones use the safe-area-aware floating tab bar and a single Add expense action. Directory-to-group navigation now behaves consistently across sizes and returns to the top when changing views. Group expenses and neutral/selected member balances stay clear.

Use the existing moss, mist, champagne and paper palette, Georgia for desktop/dialog display headings and system sans for phone navigation and ledger content. The signature remains frosted moss glass with white edges, rather than more illustrations/cards. Consolidated responsive rules replace the accumulated conflicting overrides. Wide ledgers retain expense/balance columns; narrower layouts stack them. At the smallest widths, dates/amount fields and expense amounts stack rather than overflow.

Preview is the focus: identities, amount, every share, rounding note and confirmation are shown before input tools. The transcript becomes an explicit Edit words disclosure at preview, automatically opening for uncertain speech; it is always open while entering/clarifying. Readback and longer dictation guidance move under Voice options. Edit details restores populated fields and focus. Native dialogs, labels, focus rings, live status/error announcements, reduced-motion, reduced-transparency and forced-color styles remain in place. Existing 180ms pointer entry and instant keyboard navigation are retained; no new animation or asset dependency is added.
