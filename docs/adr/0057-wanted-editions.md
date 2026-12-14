# A want records the editions the reader wants

## Decision

Store the format on the want. Both is the default for new wants and for records made before the choice existed. An admin who asks for another edition from the shelf adds it to the same want. Only an explicit change at the desk can narrow the choice.

A shelved edition counts immediately. Making a reading copy and aligning a pair can take time, and neither step changes which editions the reader owns. A PDF cannot fill the text side of a pair.

## Consequences

The shelf can ask for an edition without subscribing to every admin's desk activity. Repeating a request keeps current offers and leaves searches in progress alone. Changing the choice at the desk starts a new search for any missing editions, even when the previous search covered them. This keeps the offers and search diagnostics tied to the same choice.

If a book joins an existing work on the shelf, remember that work as the holder. Its id survives withdrawal and reuse of the same want id. Matching title and author alone would risk combining distinct works. See the [acquiring guide](../acquiring/how-it-works.md) for the search rules and [older wants](../issues/0022-older-wants.md) for limits on recovering that link.
