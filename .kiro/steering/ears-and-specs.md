---
inclusion: manual
---
# How Testament writes specs for users' macros (also how we write ours)
- Requirements use EARS: "WHEN <trigger> THE SYSTEM SHALL <response>", "IF <condition> THEN THE SYSTEM SHALL ...".
- Each generated requirement for a user macro has an id (REQ-n), plain-English text, and a citation `Module:lineStart-lineEnd`.
- One behaviour per requirement. Thresholds and constants appear literally (e.g. "caps the discount at 15%").
- Every requirement maps to at least one property in the oracle.
