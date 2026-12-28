# Import contacts from a CSV file

The screens are in `screens.md`. Draw the flow below in
`flows/import.excalidraw.md`.

1. On the contact list (`contacts`), the user clicks Import.
2. In the upload dialog (`import-upload`), they choose a file and click
   Upload.
3. On the column mapping step (`import-mapping`), they click Import
   contacts.
4. The app checks the rows. When every row is valid, the contact list shows
   the result (`contacts-imported`).
5. When some rows are invalid, the error list (`import-errors`) shows them.
   From there, Back to mapping returns to the column mapping step.

Show which control the user acts on at each step.
