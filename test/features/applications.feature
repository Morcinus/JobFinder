Feature: Tracking sent applications

  Scenario: Record a submission and update its status after a response
    Given a backend application is ready to submit
    When I open Job Applying manually
    And I mark the application as applied
    Then the header should show 1 application waiting for a reply
    When I open the Applications tab
    Then "Backend opening" should be listed under "Waiting for reply"
    When I move "Backend opening" from "Waiting for reply" to "Active"
    Then "Backend opening" should be listed under "Active"
    And the header should show 0 applications waiting for a reply
    When I move "Backend opening" from "Active" to "Declined"
    Then "Backend opening" should be listed under "Declined"
    When I return to Today
    Then the progress should be 1 application and 1 swipe today

  Scenario: Backfill previous submissions and decline them at the 14-day deadline
    Given sent applications include recent and overdue legacy records and an older active interview
    When I restart JobFinder
    And I open the Applications tab
    Then "Recent submission" should be listed under "Waiting for reply"
    And "Overdue submission" should be listed under "Declined"
    And "Ongoing interview" should be listed under "Active"
    And the header should show 1 application waiting for a reply
    When one hour passes
    Then "Recent submission" should be listed under "Declined"
    And "Ongoing interview" should be listed under "Active"
    And the header should show 0 applications waiting for a reply
    And "Recent submission" should be saved in Git as "Declined"
    When I move "Recent submission" from "Declined" to "Active"
    Then "Recent submission" should be listed under "Active"
