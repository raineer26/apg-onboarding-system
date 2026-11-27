-- The days each intern cleans (the HR sheet's weekly "Cleaners" roster), e.g. 'tue' or 'mon,thu'. Empty when none.
ALTER TABLE interns ADD COLUMN cleaning_days TEXT NOT NULL DEFAULT '';
