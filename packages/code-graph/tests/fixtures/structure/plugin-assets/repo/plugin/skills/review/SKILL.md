---
name: review
description: "Review a diff with the reviewer agents."
triggers:
  - review PR
  - code review
---

# Review

Spawn `code-reviewer` for each file, then ask gestalt:architect for a design check.
An architect in general prose does not count as a reference.
