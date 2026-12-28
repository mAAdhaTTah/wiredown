## Contacts

```wiredown
window: Contacts
  row:
    h2: Contacts
    text: 128 contacts #count
    button: Import #import
    button: *New contact #new
  grid #list
  Name | Email | Company
  Ines Okafor | ines@example.com | Northwind
  Ravi Menon | ravi@example.com | Fabrikam
  Tove Lind | tove@example.com | Contoso
```

^contacts

## Upload a file

```wiredown
dialog: Import contacts
  text: Upload a CSV file with one contact per row.
  field: File | input: contacts-may.csv #file
  row:
    button: Cancel #cancel
    button: *Upload #upload
```

^import-upload

## Map columns

```wiredown
dialog: Import contacts
  text: Match the columns of contacts-may.csv to contact fields.
  form: Columns #columns
    field: full_name | dropdown: *Name | Email | Company #map-name
    field: mail | dropdown: Name | *Email | Company #map-email
    field: org | dropdown: Name | Email | *Company #map-company
  row:
    button: Cancel #cancel
    button: *Import contacts #start
```

^import-mapping

## Rows with errors

```wiredown
dialog: Import contacts
  alert: {warning} 2 of 40 rows could not be imported. #summary
  grid #errors
  Row | Problem
  7 | Email is missing
  19 | Email is not valid
  row:
    button: Back to mapping #back
    button: *Close #close
```

^import-errors

## Contacts after the import

```wiredown
extends: contacts
replace: count
  text: 168 contacts #count
before: list
  alert: {check} 40 contacts were imported from contacts-may.csv. #imported
```

^contacts-imported
