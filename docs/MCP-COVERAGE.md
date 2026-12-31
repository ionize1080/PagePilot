# MCP coverage · 0.6.2

Word exposes 141 tools, including the 120 upstream tools. Workspaces expose 12 tools. See [workspaces and analysis](WORKSPACES.md), [object editing](OBJECT-EDITING.md), the [Word inventory](tool-inventory.json) and the [workspace inventory](workspace-tool-inventory.json).

- `pagepilot_table_layout` formats a table with three rules, repeating headers, a diagonal, row splitting controls and a limited set of formulas. `pagepilot_text_layout` sets physical and character indents, paragraph and line spacing, grid snapping, separate East Asian and Latin fonts, letter spacing, font size, alignment, pagination and a per-section first-page option.
- `pagepilot_export_pdf` exports to a unique local path. `pagepilot_object_create` accepts native charts, SmartArt, vector canvases and layered flowcharts. Only a new chart's internal data workbook can be populated.
- The existing live paragraph insertion, table insertion and table formatting tools use host validation, Word readback and nonce-bound receipt recovery. A transport error never authorizes a second write.
- `pagepilot_selection` reads the current normal selection in its own story, excluding hidden text and field codes. Carets and non-text selections return no text.
- The managed `search_and_replace` and `track_replace` adapters operate on original plain runs in closed DOCX files. Both preflight and verify the package before replacement. Inspect `skippedParagraphs` for complex matches.
- `pagepilot_header_lines` inspects paragraph borders in primary, first and even headers or footers and reports the full linked section range.
- `pagepilot_remove_header_lines` changes selected edges after validation and approval. It never unlinks sections, clears the story or resets the style.
- `pagepilot_replace_batch` applies up to 32 related literal edits after checking the entire batch. Failure reports the failing input index when known.
- Native object edits and creation validate handles, arguments and scope before approval. Verified rollbacks and rejected preflights have distinct receipts. An unresolved receipt keeps writes locked.
- `workspace_view` accepts video time windows, a timestamp and an optional crop. `workspace_read` supplies video metadata and available embedded text captions. Sampled frames do not establish full coverage.

New live coverage includes story/page scopes; section layout/columns and primary/first/even headers/footers; physical cells, split/merge, row/column editing and per-border formatting; fields, bookmarks, notes, TOC, content controls and custom styles; existing images, equations, text boxes, shapes, chart series and OLE properties. Object handles bind to the document and a normalized all-story Flat OPC hash. Mutations validate, back up, use a custom undo record and explicitly report recovery status.

Word version, document compatibility mode, protection and per-object COM support are all considered. Word 2010 does not expose threaded comments or repeating-section controls; a newer Word opening an old compatibility-mode file may still lack newer control types. Use the returned property schema and unavailableProperties rather than assuming every property exists.

Corrections include exact full-path document binding, cross-reference enum values, image option validation before insertion, and format/story-aware change detection. The new tools use the existing approval path; they cannot alter approval mode.

This is not full Word COM coverage or certification of every upstream behavior. Common embedded PDF/Office payloads can now be extracted for reference reading without activation; OLE internal editing, all chart axis/data-label properties, all OMath function nodes, native document comparison, task-level change attribution and arbitrary SmartArt templates remain outside this interface. Word 2010 physical-machine validation remains pending. Offline workspace analysis creates independent auditable XLSX copies; it does not replace Excel or automatically verify every number in a report.
