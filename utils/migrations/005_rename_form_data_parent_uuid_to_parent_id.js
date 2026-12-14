export default {
  id: "005_rename_form_data_parent_uuid_to_parent_id",
  description: "Rename parent_uuid column to parent_id on form_data",

  up: [
    `ALTER TABLE form_data RENAME COLUMN parent_uuid TO parent_id;`
  ],
  down: [
    `ALTER TABLE form_data RENAME COLUMN parent_id TO parent_uuid;`
  ]
};