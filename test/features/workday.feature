Feature: Review and apply for jobs

  Scenario: Apply first once a swipe has a draft, then complete the review goal
    Given the daily goals are 1 application and 2 swipes
    When I scan for 25 jobs
    Then the scan should finish
    And I should see the "Backend Developer" review card
    When I change the card rank to B
    Then I should see the "Backend Developer" review card
    When I choose "To apply" on the card
    Then I should see the application draft for "Backend Developer"
    When I ask Codex to answer "When can you start?"
    Then I should see a copyable answer
    When I mark the application as applied
    Then I should see the "Full Stack Developer" review card
    When I drag the card left
    Then I should see "Daily goals complete"
    And the progress should be 1 application and 2 swipes today
    When the clock rolls over to the next day
    Then the progress should be 0 applications and 0 swipes today

  Scenario: Swipe using the button while a scan runs
    Given I have a classified review card
    And Jobs.cz is waiting on a response
    When I scan for 25 jobs
    And I choose "Not interested" on the card
    Then the progress should be 0 applications and 1 swipe today
    When Jobs.cz responds
    Then the scan should finish

  Scenario: Prepare a draft during an ongoing scan
    Given I have a classified review card
    And Jobs.cz is waiting on a response
    When I scan for 25 jobs
    And I drag the card right
    Then I should see the application draft for "Classified fixture"
    When Jobs.cz responds
    Then the scan should finish
