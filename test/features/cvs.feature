Feature: CV versions

  Scenario: Use the primary CV text and download the independently recommended version
    Given the daily goals are 1 application and 25 swipes
    When I upload the "full-stack-cs" CV with the text "Original profile"
    And I set "full-stack-cs" as my primary CV
    And I upload the "full-stack-cs" CV with the text "Vývoj API v Kotlinu"
    And I upload the "backend-en" CV with the text "Backend application PDF"
    And I restart JobFinder
    And I scan for 25 jobs
    Then the scan should finish
    When I choose "To apply" on the card
    Then I should see the application draft for "Backend Developer"
    And the recommended CV should be "backend-en" and downloadable
    And Codex should receive "Vývoj API v Kotlinu" for ranking and the cover letter

  Scenario: Warn about a missing version and make it downloadable after upload
    Given the daily goals are 1 application and 25 swipes
    When I upload the "backend-cs" CV with the text "Backend česká verze"
    And I return to Today
    And I scan for 25 jobs
    Then the scan should finish
    When I choose "To apply" on the card
    Then the recommended CV should be "backend-en" and missing
    When I upload the "backend-en" CV with the text "Backend English version"
    And I return to Today
    Then the recommended CV should be "backend-en" and downloadable

  Scenario: Recommend a CV for an existing application draft
    Given an existing application draft has no CV recommendation
    When I open Job Applying manually
    Then the recommended CV should be "backend-en" and missing
    And the existing cover letter should be preserved

  Scenario: Warn when a primary CV has no selectable text
    When I upload the "backend-en" CV with the text ""
    And I set "backend-en" as my primary CV
    Then I should see "This PDF has no selectable text"
