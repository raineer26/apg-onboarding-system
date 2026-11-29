-- The day the hours rendered were counted up to, set with the hours (Update hours, the attendance import). The pace
-- and the estimated end date count from it, so hours typed in a few days late do not make an intern look behind.
-- For interns already here: the day of their last hours change in the activity log (Manila time), when there is one.
ALTER TABLE interns ADD COLUMN hours_as_of TEXT;
UPDATE interns
   SET hours_as_of = (
     SELECT date(MAX(a.created_at), '+8 hours')
       FROM activity a
      WHERE a.intern_id = interns.id
        AND (a.action LIKE 'Set hours rendered%' OR a.action LIKE 'Added from the attendance system%')
   )
 WHERE completed_hours > 0;
