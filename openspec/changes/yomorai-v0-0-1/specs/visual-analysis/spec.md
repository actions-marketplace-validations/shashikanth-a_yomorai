# Spec Delta

## Purpose

Detects and describes visual differences between production and preview, deterministically first, with a vision model limited to describing what is observably different.

## ADDED Requirements

### Requirement: Deterministic pixel comparison
ID VISUAL-001. For each comparable checkpoint pair, Yomorai SHALL compute a pixel diff with a configurable per-pixel threshold and anti-aliasing tolerance, producing a diff ratio, a diff mask image and bounding regions of changed areas.

#### Scenario: Identical renders
- **WHEN** both screenshots are identical after masking
- **THEN** the diff ratio is 0 and no visual difference is reported

### Requirement: Masking and normalization
ID VISUAL-002. Comparisons SHALL apply masks for configured selectors and built-in dynamic-content detectors (timestamps, relative times, randomized IDs, ad slots, carousels, video), and SHALL report which regions were masked and why.

#### Scenario: Timestamp masked
- **WHEN** a footer shows the current time in both environments
- **THEN** that region is masked, excluded from the diff ratio and listed in the masked-region report

### Requirement: Structural visual signals
ID VISUAL-003. Yomorai SHALL detect layout shift of matched elements, missing or added elements, overlays covering interactive elements, and changes in computed typography, colour, spacing and image source for matched elements, using DOM geometry alongside pixels.

#### Scenario: Button moved
- **WHEN** a matched button's bounding box moves 24px down between environments
- **THEN** a layout-shift difference is reported with both boxes and the element's selector

### Requirement: Model describes, does not judge
ID VISUAL-004 (critical). The vision model SHALL receive only screenshots, diff masks and deterministic region data, and SHALL return schema-validated descriptions (difference description, approximate location, affected component if identifiable, severity estimate, confidence, evidence references). It SHALL NOT classify a difference as intended or regression.

#### Scenario: Model output includes a verdict
- **WHEN** the visual model returns a field asserting "this is a regression"
- **THEN** the field is discarded by schema validation and the description is kept without a verdict

### Requirement: Evidence references must resolve
ID VISUAL-005 (critical). Every evidence reference in a visual description SHALL resolve to a stored evidence item from the same review; descriptions with unresolved references SHALL be rejected.

#### Scenario: Hallucinated region
- **WHEN** a description references a region ID that does not exist
- **THEN** the description is rejected and recorded as `invalid_model_output`
