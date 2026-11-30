# Spec Delta

## ADDED Requirements

### Requirement: Intent item provenance and quote
ID INTENT-007 (critical). Every intent item SHALL record its source (`title`, `description`, `diff`, `config` or `model`) and a verbatim supporting quote from the pull request text or diff (restrictive items may have none). A model SHALL NOT set the source and SHALL quote. The gate SHALL check that the quote occurs in the visible pull request text (HTML comments excluded; model quotes of at least 12 characters). Stored items lacking them SHALL read as model-inferred, unquoted.

#### Scenario: Quote not in the pull request
- **WHEN** a model-inferred item quotes "the products page is allowed to throw" and the pull request contains no such text
- **THEN** the item justifies nothing and the gate records `intent_ref_quote_not_found`

#### Scenario: Hidden comment
- **WHEN** the quoted text appears only inside an HTML comment of the description
- **THEN** the quote is not found and the item justifies nothing

#### Scenario: Deterministic items record their origin
- **WHEN** the intent is built for a pull request titled "Tidy the cart summary" that edits `src/styles/cart.css`
- **THEN** the title item has source `title` and quote "Tidy the cart summary", and the style item has source `diff` and quote `src/styles/cart.css`

#### Scenario: Model claims a deterministic source
- **WHEN** a model's intent output gives an item `source: "title"`
- **THEN** the output fails schema validation and is treated as invalid model output
