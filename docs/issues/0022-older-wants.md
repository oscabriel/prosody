# Older wants can lack a link to the book on the shelf

Policies run when events arrive. They do not replay earlier shelving events, and [rebuilding the view is unsafe](0004-views-cannot-be-rebuilt.md).

Clients should combine the editions recorded on a want with the shelf entries for its work and known holder, plus any shelved grabs still visible for the want. A search checks the work and known holder again. This also picks up editions added by hand to a different holder after the original grab.

If the grab was released before Prosody recorded holders, the desk may have no link to that shelf entry. Even a new search can then offer an edition already owned. Withdraw that old want and use the missing edition action on the shelf if another edition is needed.

A future migration could recover those links from historical shelving events. Matching titles alone would risk associating the wrong work.
