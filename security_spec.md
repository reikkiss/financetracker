# Security Specification — Balance & Ledger Shared Accounts

## 1. Data Invariants
1. **Default-Deny Safety Net**: Every path not explicitly matched is denied (`match /{document=**} { allow read, write: if false; }`).
2. **Verified Email Gate**: All authenticated data reads (`get`) and writes (`create`, `update`, `delete`) enforce `request.auth != null && request.auth.token.email_verified == true`.
3. **PII Isolation (`/users/{userId}`)**: Users can only `get`, `create`, `update`, or `delete` their own `/users/{userId}` document (`request.auth.uid == userId`). `allow list` is explicitly denied (`false`).
4. **Budget Ownership & Bounded Sharing (`/budgets/{budgetId}`)**:
   - `userId` is immutable after creation (`incoming().userId == existing().userId`).
   - Collaborator list `sharedWithEmails` is bounded to at most `15` lowercase email strings.
   - Only the account owner (`userId`) can delete a budget or modify its metadata/name/limit/`sharedWithEmails`.
   - Shared collaborators (`request.auth.token.email.lower() in existing().sharedWithEmails`) can only:
     1. Update balance/tracking state (`actualUsedAmount`, `accountBalance`, `openingBalance`, `loanQuotas`, `items`, `installments`, `loanTermMonths`, `monthlyQuota`, `limit`, `loanStartDate`), or
     2. Leave the shared account by removing only their own email from `sharedWithEmails`.
5. **Transaction Access & Relational Integrity (`/transactions/{txId}`)**:
   - On `create`, `incoming().userId == request.auth.uid` and any referenced `budgetId` or `transferToBudgetId` must exist in `/budgets/` and be owned by or shared with the caller.
   - Transactions belong to the owner (`userId`) and any collaborators listed in `sharedWithEmails` (bounded to `16` lowercase emails: owner + up to 15 collaborators).
   - Collaborators can `list`, `get`, `update`, or `delete` transactions shared with their verified email, and `userId` remains immutable.
6. **Secondary Collections (`/goals/{goalId}`, `/investments/{invId}`)**:
   - Strictly isolated to their `userId` owner; no blanket `isSignedIn()` reads or writes.

## 2. The "Dirty Dozen" Adversarial Payloads (Expected: `PERMISSION_DENIED`)
1. **Identity Spoofing on User Create**: `POST /users/victimUid` with `{ id: "victimUid", ... }` by `attackerUid` -> rejected (`request.auth.uid == userId`).
2. **User PII Blanket List**: `LIST /users` by any signed-in user -> rejected (`allow list: if false`).
3. **Ghost Field / Shadow Update on Budget**: `PATCH /budgets/b_1` adding `{ isAdmin: true }` -> rejected (`hasOnly(...)` schema check).
4. **Ghost Field / Shadow Update on Transaction**: `POST /transactions/tx_1` adding `{ approvedBySystem: true }` -> rejected (`hasOnly(...)` schema check).
5. **Unverified Email Collaborator Spoof**: Signed-in token with `email: "partner@example.com"` and `email_verified: false` attempting `GET /budgets/b_shared` -> rejected (`isVerifiedEmail()`).
6. **Collaborator Account Hijack (`userId` swap)**: Collaborator on `b_shared` runs `PATCH /budgets/b_shared` setting `{ userId: "collabUid" }` -> rejected (`incoming().userId == existing().userId`).
7. **Collaborator Escalation (`sharedWithEmails` injection)**: Collaborator on `b_shared` runs `PATCH /budgets/b_shared` adding `"stranger@evil.com"` to `sharedWithEmails` -> rejected (only owner branch may add emails; collaborator leave branch requires `size() == existing().size() - 1` and self-removal).
8. **Collaborator Account Deletion**: Collaborator runs `DELETE /budgets/b_shared` -> rejected (`isBudgetOwner()`).
9. **Orphan / Foreign Budget Linking on Transaction Create**: Attacker creates `tx_evil` with `{ userId: "attackerUid", budgetId: "victimPrivateBudget" }` -> rejected (`canAccessBudget(incoming().budgetId)`).
10. **ID Poisoning / Resource Exhaustion**: Attacker creates `/budgets/<150-char-invalid-id!@#>` or passes a 10,000-char `title` -> rejected (`isValidId()` and `.size() <= 200`).
11. **Unbounded Array Exhaustion**: Attacker writes `sharedWithEmails` with 20 entries or `items` with 500 entries -> rejected (`.size() <= 15` / `.size() <= 200`).
12. **Blanket Transaction List Scraping**: Signed-in attacker calls `collection('transactions')` without `where('userId', '==', uid)` or `where('sharedWithEmails', 'array-contains', email)` -> rejected (`allow list` inspects `resource.data`).

## 3. Verification Strategy
- Static analysis via `npx eslint DRAFT_firestore.rules` and `npx eslint firestore.rules` using `@firebase/eslint-plugin-security-rules`.
- Rules deployment to project `seashore-be233` (`seashore` database) via `DeployRules`.
- Build & TypeScript check via `compile_applet` and `lint_applet`.
