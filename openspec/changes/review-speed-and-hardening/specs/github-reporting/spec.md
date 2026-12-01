# Spec Delta

## ADDED Requirements

### Requirement: Comment enrichment without changing the check
ID GH-005. When the verdict is published before the visual descriptions (LIFE-015), the check run SHALL be completed with its conclusion then and the comment SHALL say descriptions are being added; the enrichment SHALL update only the consolidated comment (GH-002), with the descriptions or a note that none could be produced. Descriptions ready before the verdict SHALL be part of the one publication.

#### Scenario: Enrichment
- **WHEN** the descriptions for two findings arrive after the verdict
- **THEN** one comment update adds them, the check run is not updated, and the comment no longer says descriptions are being added
