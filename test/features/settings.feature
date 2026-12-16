Feature: Settings and tracked data

  Scenario: Save a clean search, preferences, and a template with isolated commits
    Given another file is staged in Git
    When I save a tracked Jobs.cz search URL in Settings
    Then the saved URL should retain the search filters
    When I save my Markdown preferences and cover letter
    And I save a private email address
    Then Git should contain the preferences and cover letter edits
    And Git should retain only the other staged file
    And the private email should stay out of tracked data

  Scenario: Retry a commit after clearing a Git conflict
    Given the preferences file already has staged changes
    When I save my Markdown preferences
    Then I should see "Git commit pending"
    When I clear the staged preferences and retry the commit
    Then Git should contain the preferences edit
