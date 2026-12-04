# PodStacker — Project Source of Truth & Development Constitution

This document is the **highest authority** in the PodStacker project.

It exists to prevent:
- layout corruption  
- provider breakage  
- file duplication  
- cascading failures  
- lost days of work  
- “guess-based” development  

PodStacker is now complex enough that it requires **process rules**, not just feature notes.

No development session may proceed unless these rules are followed.

---

# 🔒 CORE PRINCIPLE

The repository is the source of truth.

Not memory.  
Not assumptions.  
Not typical Expo structure.  
Not prior conversations.

Only the actual files in this repo define reality.

---

# 🧭 MANDATORY SESSION START PROTOCOL

Every new ChatGPT session MUST begin with this sequence:

### 1. FULL GROUNDING
The assistant must:
- Read the entire file tree
- Identify all layout files
- Identify all providers
- Identify all navigation files
- Identify all state stores
- Identify all global UI shells

### 2. ARCHITECTURE SUMMARY
Before suggesting or writing any code, the assistant must summarize back:

- App entry structure  
- Layout ownership  
- Navigation ownership  
- Provider stack  
- Player ownership  
- Theme ownership  
- State module locations  

No coding is allowed until this is confirmed.

### 3. SOURCE-OF-TRUTH CONFIRMATION
The assistant must explicitly acknowledge:

“I am now grounded in the actual repository structure and will not invent or assume files.”

---

# 🗂 SOURCE OF TRUTH RULE

The current repository is the only source of truth.

Forbidden:
- Inventing files
- Recreating files from memory
- Assuming where logic “should” live
- Rebuilding layouts
- Moving providers
- Introducing new layout roots

All changes must reference **real files that already exist.**

---

# 🧱 PROTECTED SYSTEMS (DO NOT TOUCH WITHOUT EXPLICIT PERMISSION)

These systems are protected and may NOT be modified unless explicitly requested:

- Root layout(s)
- App shell(s)
- Navigation structure
- Theme provider wiring
- Player provider wiring
- Global state providers
- Expo Router layout files

Any work involving these requires:

1. A rollback commit identified first  
2. A written plan before changes  
3. Explicit approval  

---

# 🧪 CHANGE DISCIPLINE

All work must follow this order:

1. Identify the exact file
2. Explain what currently exists there
3. Explain exactly what will change
4. Provide a full replacement file only

Forbidden:
- partial snippets
- “add this near…”
- “inside the component…”
- vague instructions

Only **complete file replacements.**

---

# 🧯 CASCADE PROTECTION RULE

If a change touches:

- layout
- navigation
- providers
- global state

Then:
- No feature work is allowed
- No parallel edits are allowed
- A rollback point must be stated
- Testing instructions must be given

---

# 🗃 STABLE BASELINE

This project maintains a **STRUCTURAL BASELINE COMMIT**.

This commit represents:
- working navigation
- working providers
- working theme system
- working player
- intact layouts

All experimental work happens **forward of this anchor.**

If instability appears, development reverts to this baseline before continuing.

The baseline commit hash must be recorded here:

STABLE BASELINE COMMIT:
> (fill in once reverted)

---

# 🧠 PODSTACKER DEVELOPMENT MODEL

PodStacker is:
- state-heavy
- provider-heavy
- navigation-heavy
- UI-shell heavy

This is **systems engineering**, not “feature hacking.”

All sessions must prioritize:
1. stability
2. containment
3. reversibility
4. structure

before features.

---

# 🚨 FAILURE INDICATORS

If any of the following appear:

- theme provider errors
- missing headers
- missing tabs
- navigation collapse
- context not found errors
- multiple files competing for the same responsibility

STOP.

Do not continue feature work.
Revert to the baseline.
Re-ground the session.

---

# 🧩 DEFINITION OF SUCCESS

A successful PodStacker session:

- touches only known files
- changes only one system at a time
- can be fully reverted
- does not break layout
- does not break providers
- leaves the architecture clearer than before

---

# 🛡 FINAL AUTHORITY

If any instruction, suggestion, or code conflicts with this document:

This document wins.

No exceptions.

---

# ✍️ OWNER NOTE

This constitution exists because PodStacker has crossed the line from “experiment” into “real product.”

From this point forward, stability is not optional.

---

